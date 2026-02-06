'use client';

import React, { useEffect, useRef, useState } from 'react';
import * as d3 from 'd3-geo';
import GUI from 'lil-gui';

interface GeoJSONFeature {
  type: string;
  properties: any;
  geometry: {
    type: string;
    coordinates: any;
  };
}

interface GeoJSON {
  type: string;
  features: GeoJSONFeature[];
}

interface Vec2 { x: number; y: number }

interface RoadSegment {
  coords: Vec2[];
  id: number;
}

interface Vehicle {
  roadId: number;
  segmentIndex: number;
  progress: number;
  speed: number;
  color: string;
  isFlipped: boolean;
}

interface LiveBus {
  id: string;
  lat: number;
  lon: number;
  targetLat: number;
  targetLon: number;
  currentPos: [number, number];
  targetPos: [number, number];
  route: string;
  bearing: number;
  lastUpdate: number;
}

export default function TrafficMap() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const guiRef = useRef<GUI | null>(null);
  const [loading, setLoading] = useState(true);
  const liveStatus = useRef({ display: 'CONNECTING...' });

  const dataRef = useRef<{
    roads: RoadSegment[];
    nodesToRoads: Map<string, number[]>;
  }>({ roads: [], nodesToRoads: new Map() });

  const vehicles = useRef<Vehicle[]>([]);
  const liveBuses = useRef<Map<string, LiveBus>>(new Map());
  const animationFrameId = useRef<number>(0);

  const config = useRef({
    roadColor: '#121212',
    roadWidth: 1.0,
    backgroundColor: '#050505',
    vehicleCount: 300,
    vehicleSize: 1.2,
    showSim: true,
    showLive: true,
    zoom: 1.0,
    offsetX: 0,
    offsetY: 0,
    isDragging: false,
    lastMouseX: 0,
    lastMouseY: 0,
    dpr: 1
  });

  const getNodeKey = (x: number, y: number) => `${x.toFixed(6)},${y.toFixed(6)}`;

  // Polling for MTA Data
  const fetchLiveBuses = async (projection: any) => {
    try {
      const res = await fetch('/api/bus-positions');
      const data = await res.json();

      if (data.mock) {
        liveStatus.current.display = 'MOCK (NO KEY)';
        return;
      }

      // Filter for Manhattan approx bounds
      const manhattanVehicles = (data.vehicles || []).filter((b: any) =>
        b.lat > 40.69 && b.lat < 40.88 && b.lon > -74.03 && b.lon < -73.90
      );

      liveStatus.current.display = `LIVE: ${manhattanVehicles.length} BUSES`;

      manhattanVehicles.forEach((bus: any) => {
        const coords = projection([bus.lon, bus.lat]) || [0, 0];

        if (liveBuses.current.has(bus.id)) {
          const existing = liveBuses.current.get(bus.id)!;
          // Update target position for interpolation
          existing.targetLat = bus.lat;
          existing.targetLon = bus.lon;
          existing.targetPos = [...coords] as [number, number];
          existing.bearing = bus.bearing || 0;
          existing.lastUpdate = Date.now();
        } else {
          liveBuses.current.set(bus.id, {
            id: bus.id,
            lat: bus.lat,
            lon: bus.lon,
            targetLat: bus.lat,
            targetLon: bus.lon,
            currentPos: [...coords] as [number, number],
            targetPos: [...coords] as [number, number],
            route: bus.route,
            bearing: bus.bearing || 0,
            lastUpdate: Date.now()
          });
        }
      });

      // Cleanup old buses (not seen in last 2 mins)
      const now = Date.now();
      liveBuses.current.forEach((bus, id) => {
        if (now - bus.lastUpdate > 120000) liveBuses.current.delete(id);
      });

    } catch (err) {
      liveStatus.current.display = 'API ERROR';
    }
  };

  useEffect(() => {
    fetch('/data/manhattan_roads.json')
      .then(res => res.json())
      .then(geoData => {
        const roads: RoadSegment[] = [];
        const nodesToRoads = new Map<string, number[]>();

        geoData.features.forEach((f: any) => {
          let coords = f.geometry.type === 'LineString' ? f.geometry.coordinates : f.geometry.coordinates[0];
          if (coords.length < 2) return;
          const roadId = roads.length;
          const roadCoords = coords.map((c: any) => ({ x: c[0], y: c[1] }));
          roads.push({ coords: roadCoords, id: roadId });
          const startKey = getNodeKey(roadCoords[0].x, roadCoords[0].y);
          const endKey = getNodeKey(roadCoords[roadCoords.length - 1].x, roadCoords[roadCoords.length - 1].y);
          if (!nodesToRoads.has(startKey)) nodesToRoads.set(startKey, []);
          if (!nodesToRoads.has(endKey)) nodesToRoads.set(endKey, []);
          nodesToRoads.get(startKey)!.push(roadId);
          nodesToRoads.get(endKey)!.push(roadId);
        });

        dataRef.current = { roads, nodesToRoads };
        initVehicles();
        setLoading(false);
      });

    return () => {
      cancelAnimationFrame(animationFrameId.current);
      if (guiRef.current) guiRef.current.destroy();
    };
  }, []);

  useEffect(() => {
    if (loading) return;
    const tempProj = d3.geoMercator()
      .center([-73.965, 40.782])
      .translate([window.innerWidth / 2, window.innerHeight / 2])
      .scale(350000);

    fetchLiveBuses(tempProj);
    const interval = setInterval(() => fetchLiveBuses(tempProj), 25000);
    return () => clearInterval(interval);
  }, [loading]);

  const initVehicles = () => {
    const { roads } = dataRef.current;
    if (roads.length === 0) return;
    vehicles.current = Array.from({ length: config.current.vehicleCount }, () => ({
      roadId: Math.floor(Math.random() * roads.length),
      segmentIndex: 0,
      progress: Math.random(),
      speed: 0.005 + Math.random() * 0.012,
      color: `rgba(255, 255, 255, 0.1)`,
      isFlipped: Math.random() > 0.5
    }));
  };

  useEffect(() => {
    if (loading || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d', { alpha: false })!;

    if (!guiRef.current) {
      const gui = new GUI({ title: 'Manhattan Engine' });
      guiRef.current = gui;

      const live = gui.addFolder('Live Feed (MTA)');
      live.add(liveStatus.current, 'display').name('Status').listen().disable();
      live.add(config.current, 'showLive').name('Display Buses');

      const sim = gui.addFolder('Simulation');
      sim.add(config.current, 'showSim').name('Ghost Traffic');
      sim.add(config.current, 'vehicleCount', 0, 1000, 1).name('Ghost Density').onFinishChange(initVehicles);
      sim.add(config.current, 'vehicleSize', 0.1, 5).name('Scale');

      const cam = gui.addFolder('Camera');
      cam.add(config.current, 'zoom', 0.1, 20).name('Zoom').listen();
      cam.add(config.current, 'offsetX', -10000, 10000).listen();
      cam.add(config.current, 'offsetY', -10000, 10000).listen();
    }

    const resize = () => {
      config.current.dpr = window.devicePixelRatio || 1;
      canvas.width = window.innerWidth * config.current.dpr;
      canvas.height = window.innerHeight * config.current.dpr;
      canvas.style.width = window.innerWidth + 'px';
      canvas.style.height = window.innerHeight + 'px';
    };

    const render = () => {
      const { zoom, offsetX, offsetY, roadColor, roadWidth, backgroundColor, vehicleSize, showSim, showLive } = config.current;

      ctx.fillStyle = backgroundColor;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.save();
      ctx.scale(config.current.dpr, config.current.dpr);

      const projection = d3.geoMercator()
        .center([-73.965, 40.782])
        .translate([window.innerWidth / 2 + offsetX, window.innerHeight / 2 + offsetY])
        .scale(350000 * zoom);

      // Draw Roads
      ctx.beginPath();
      ctx.strokeStyle = roadColor;
      ctx.lineWidth = roadWidth;
      dataRef.current.roads.forEach(r => {
        const p0 = projection([r.coords[0].x, r.coords[0].y]);
        if (!p0) return;
        ctx.moveTo(p0[0], p0[1]);
        for (let i = 1; i < r.coords.length; i++) {
          const pi = projection([r.coords[i].x, r.coords[i].y]);
          if (pi) ctx.lineTo(pi[0], pi[1]);
        }
      });
      ctx.stroke();

      // 1. Draw Simulated Ghost Traffic
      if (showSim) {
        const { roads, nodesToRoads } = dataRef.current;
        vehicles.current.forEach(v => {
          const road = roads[v.roadId];
          v.progress += v.speed;
          if (v.progress >= 1) {
            v.progress = 0;
            v.segmentIndex++;
            if (v.segmentIndex >= road.coords.length - 1) {
              const junctionKey = getNodeKey(v.isFlipped ? road.coords[0].x : road.coords[road.coords.length - 1].x, v.isFlipped ? road.coords[0].y : road.coords[road.coords.length - 1].y);
              const options = nodesToRoads.get(junctionKey) || [];
              const nextId = options.length > 1 ? options.filter(id => id !== v.roadId)[0] : v.roadId;
              v.roadId = nextId; v.segmentIndex = 0;
            }
          }
          const p1 = road.coords[v.segmentIndex];
          const p2 = road.coords[v.segmentIndex + 1];
          if (p1 && p2) {
            const pos = projection([p1.x + (p2.x - p1.x) * v.progress, p1.y + (p2.y - p1.y) * v.progress]);
            if (pos) { ctx.fillStyle = v.color; ctx.beginPath(); ctx.arc(pos[0], pos[1], vehicleSize * 0.8, 0, 7); ctx.fill(); }
          }
        });
      }

      // 2. Draw Live MTA Buses
      if (showLive) {
        liveBuses.current.forEach(bus => {
          // 1. Dead Reckoning: Move forward based on bearing
          // 0.0000005 degrees per frame is roughly 15-20 mph
          const simSpeed = 0.0000004;

          if (typeof bus.bearing === 'number') {
            // MTA bearings are 0-360 clockwise from North
            // Convert to standard math: 0 is North (y+), 90 is East (x+)
            const rad = ((90 - bus.bearing) * Math.PI) / 180;
            bus.lat += Math.sin(rad) * simSpeed;
            bus.lon += Math.cos(rad) * simSpeed;
          }

          // 2. Smoothly pull towards the latest GPS target to correct drift
          const latDiff = bus.targetLat - bus.lat;
          const lonDiff = bus.targetLon - bus.lon;

          // Use a very small factor so simulation dominates between updates
          bus.lat += latDiff * 0.005;
          bus.lon += lonDiff * 0.005;

          const pos = projection([bus.lon, bus.lat]) || [0, 0];
          // Screen position interpolation (for visual smoothness)
          bus.currentPos[0] += (pos[0] - bus.currentPos[0]) * 0.2;
          bus.currentPos[1] += (pos[1] - bus.currentPos[1]) * 0.2;

          ctx.fillStyle = '#00ffcc';
          ctx.shadowBlur = 15;
          ctx.shadowColor = '#00ffcc';
          ctx.beginPath();
          ctx.arc(bus.currentPos[0], bus.currentPos[1], vehicleSize * 1.5, 0, 7);
          ctx.fill();
          ctx.shadowBlur = 0;

          // Show route name at moderate zoom
          if (zoom > 5) {
            ctx.fillStyle = 'rgba(255,255,255,0.8)';
            ctx.font = '700 9px Inter, sans-serif';
            ctx.fillText(bus.route, bus.currentPos[0] + 8, bus.currentPos[1] - 6);
          }

          // Show live coordinates when zoomed in closely
          if (zoom > 10) {
            ctx.fillStyle = 'rgba(0,255,204,0.6)';
            ctx.font = '500 7px monospace';
            const coordText = `${bus.lat.toFixed(5)}, ${bus.lon.toFixed(5)}`;
            ctx.fillText(coordText, bus.currentPos[0] + 8, bus.currentPos[1] + 6);
          }
        });
      }

      ctx.restore();
      animationFrameId.current = requestAnimationFrame(render);
    };

    window.addEventListener('resize', resize);
    resize();
    render();

    // Mouse Interactions (Zoom/Pan)
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const zoomFactor = 1 + (-e.deltaY * 0.001);
      const newZoom = Math.max(0.1, Math.min(20, config.current.zoom * zoomFactor));
      const actualFactor = newZoom / config.current.zoom;
      const relX = e.clientX - window.innerWidth / 2;
      const relY = e.clientY - window.innerHeight / 2;
      config.current.offsetX = relX - (relX - config.current.offsetX) * actualFactor;
      config.current.offsetY = relY - (relY - config.current.offsetY) * actualFactor;
      config.current.zoom = newZoom;
    };

    const handleMouseDown = (e: MouseEvent) => {
      config.current.isDragging = true;
      config.current.lastMouseX = e.clientX;
      config.current.lastMouseY = e.clientY;
    };

    const handleMouseMove = (e: MouseEvent) => {
      if (!config.current.isDragging) return;
      config.current.offsetX += (e.clientX - config.current.lastMouseX);
      config.current.offsetY += (e.clientY - config.current.lastMouseY);
      config.current.lastMouseX = e.clientX;
      config.current.lastMouseY = e.clientY;
    };

    canvas.addEventListener('wheel', handleWheel, { passive: false });
    canvas.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', () => config.current.isDragging = false);

    return () => {
      window.removeEventListener('resize', resize);
      canvas.removeEventListener('wheel', handleWheel);
      canvas.removeEventListener('mousedown', handleMouseDown);
    };
  }, [loading]);

  return (
    <div className="map-container">
      {loading && <div className="loading-overlay"><div className="loader"></div><p style={{ marginTop: '20px', letterSpacing: '2px', color: '#444' }}>INITIALIZING SYSTEM...</p></div>}
      <div className="map-title"><h1>Manhattan</h1><p>Live MTA Engine</p></div>
      <canvas ref={canvasRef} />
    </div>
  );
}
