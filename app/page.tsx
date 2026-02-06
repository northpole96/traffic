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

export default function TrafficMap() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const guiRef = useRef<GUI | null>(null);
  const [loading, setLoading] = useState(true);

  const dataRef = useRef<{
    roads: RoadSegment[];
    nodesToRoads: Map<string, number[]>;
  }>({ roads: [], nodesToRoads: new Map() });

  const vehicles = useRef<Vehicle[]>([]);
  const animationFrameId = useRef<number>(0);

  const config = useRef({
    roadColor: '#111111',
    roadWidth: 1.0,
    backgroundColor: '#050505',
    vehicleCount: 500,
    vehicleSize: 1.5,
    zoom: 1.0,
    offsetX: 0,
    offsetY: 0,
    isDragging: false,
    lastMouseX: 0,
    lastMouseY: 0,
    dpr: 1
  });

  // Pre-calculate node IDs for faster lookup
  const getNodeKey = (x: number, y: number) => `${x.toFixed(6)},${y.toFixed(6)}`;

  useEffect(() => {
    fetch('/data/manhattan_roads.json')
      .then(res => res.json())
      .then(geoData => {
        const roads: RoadSegment[] = [];
        const nodesToRoads = new Map<string, number[]>();

        geoData.features.forEach((f: any, idx: number) => {
          let coords: any[] = [];
          if (f.geometry.type === 'LineString') {
            coords = f.geometry.coordinates;
          } else if (f.geometry.type === 'MultiLineString') {
            coords = f.geometry.coordinates[0];
          }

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

  const initVehicles = () => {
    const { roads } = dataRef.current;
    if (roads.length === 0) return;

    vehicles.current = Array.from({ length: config.current.vehicleCount }, () => {
      const roadId = Math.floor(Math.random() * roads.length);
      return {
        roadId,
        segmentIndex: 0,
        progress: Math.random(),
        speed: 0.005 + Math.random() * 0.015,
        color: `hsl(${Math.random() * 50 + 10}, 100%, 70%)`,
        isFlipped: Math.random() > 0.5
      };
    });
  };

  useEffect(() => {
    if (loading || !canvasRef.current) return;

    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d', { alpha: false })!;

    if (!guiRef.current) {
      const gui = new GUI({ title: 'Manhattan Engine' });
      guiRef.current = gui;
      gui.add(config.current, 'vehicleCount', 0, 3000, 10).name('Vehicles').onFinishChange(initVehicles);
      gui.add(config.current, 'vehicleSize', 0.1, 5).name('Size');
      gui.addColor(config.current, 'roadColor').name('Roads');
      gui.addColor(config.current, 'backgroundColor').name('BG');
      const cam = gui.addFolder('Camera');
      cam.add(config.current, 'zoom', 0.1, 10).listen();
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
      const { width, height, dpr } = config.current;
      const { zoom, offsetX, offsetY, roadColor, roadWidth, backgroundColor, vehicleSize } = config.current;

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

      // Update & Draw Vehicles
      const { roads, nodesToRoads } = dataRef.current;
      vehicles.current.forEach(v => {
        const road = roads[v.roadId];
        v.progress += v.speed;

        if (v.progress >= 1) {
          v.progress = 0;
          v.segmentIndex++;

          if (v.segmentIndex >= road.coords.length - 1) {
            // Find next road at junction
            const endCoord = v.isFlipped ? road.coords[0] : road.coords[road.coords.length - 1];
            const junctionKey = getNodeKey(endCoord.x, endCoord.y);
            const options = nodesToRoads.get(junctionKey) || [];

            const nextOptions = options.filter(id => id !== v.roadId);
            const nextRoadId = nextOptions.length > 0 ? nextOptions[Math.floor(Math.random() * nextOptions.length)] : v.roadId;

            const nextRoad = roads[nextRoadId];
            const startKey = getNodeKey(nextRoad.coords[0].x, nextRoad.coords[0].y);

            v.roadId = nextRoadId;
            v.segmentIndex = 0;
            v.isFlipped = startKey !== junctionKey;
          }
        }

        const coords = v.isFlipped ? [...road.coords].reverse() : road.coords;
        const p1 = coords[v.segmentIndex];
        const p2 = coords[v.segmentIndex + 1];

        if (p1 && p2) {
          const lon = p1.x + (p2.x - p1.x) * v.progress;
          const lat = p1.y + (p2.y - p1.y) * v.progress;
          const pos = projection([lon, lat]);
          if (pos) {
            ctx.fillStyle = v.color;
            ctx.beginPath();
            ctx.arc(pos[0], pos[1], vehicleSize, 0, 6.29);
            ctx.fill();
          }
        }
      });

      ctx.restore();
      animationFrameId.current = requestAnimationFrame(render);
    };

    window.addEventListener('resize', resize);
    resize();
    render();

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
      {loading && <div className="loading-overlay"><div className="loader"></div></div>}
      <div className="map-title"><h1>Manhattan</h1><p>Traffic v2.0</p></div>
      <canvas ref={canvasRef} />
    </div>
  );
}
