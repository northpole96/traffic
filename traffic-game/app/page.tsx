"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import GUI from "lil-gui";

interface Edge {
  u: string;
  v: string;
  length: number;
  coords: number[][];
}

interface GraphData {
  nodes: Record<string, number[]>;
  edges: Edge[];
}

const CITIES = {
  "London": "city_of_london_england.json",
  "Manhattan": "manhattan_new_york_usa.json",
  "Mumbai": "mumbai_india.json"
};

export default function Home() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const guiRef = useRef<GUI | null>(null);
  const [data, setData] = useState<GraphData | null>(null);
  const [loading, setLoading] = useState(true);

  const settings = useRef({
    selectedCity: "London" as keyof typeof CITIES,
    lineColor: "#1e293b",
    backgroundColor: "#020617",
    lineWidth: 1,
    vehicleColor: "#10b981",
    targetColor: "#f43f5e",
    speed: 0.005,
  });

  const transform = useRef({
    scale: 1,
    offsetX: 0,
    offsetY: 0,
  });

  const mouseState = useRef({
    isDragging: false,
    lastX: 0,
    lastY: 0,
    hoveredNode: null as string | null,
  });

  const boundsRef = useRef({ minX: 0, minY: 0, maxX: 0, maxY: 0 });

  // Vehicle State
  const vehicleRef = useRef({
    pos: [0, 0] as [number, number], // [lng, lat]
    target: null as [number, number] | null,
    waypoints: [] as [number, number][], // All coordinate points to follow (includes curve detail)
    angle: 0,
    currentNode: null as string | null,
  });

  const getLonScale = () => {
    const avgLat = (boundsRef.current.minY + boundsRef.current.maxY) / 2;
    return Math.cos((avgLat * Math.PI) / 180);
  };

  const project = useCallback((lng: number, lat: number) => {
    const lonScale = getLonScale();
    const { scale, offsetX, offsetY } = transform.current;
    const { minX, maxY } = boundsRef.current;
    const x = (lng - minX) * scale * lonScale + offsetX;
    const y = (maxY - lat) * scale + offsetY;
    return [x, y];
  }, []);

  const unproject = useCallback((x: number, y: number) => {
    const lonScale = getLonScale();
    const { scale, offsetX, offsetY } = transform.current;
    const { minX, maxY } = boundsRef.current;
    const lng = (x - offsetX) / (scale * lonScale) + minX;
    const lat = maxY - (y - offsetY) / scale;
    return [lng, lat];
  }, []);

  const calculateBounds = (graph: GraphData) => {
    let minX = Infinity, minY = Infinity, maxY = -Infinity, maxX = -Infinity;
    Object.values(graph.nodes).forEach(([x, y]) => {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    });
    boundsRef.current = { minX, minY, maxX, maxY };
  };

  const resetView = useCallback(() => {
    const b = boundsRef.current;
    const lonScale = getLonScale();
    const mapW = (b.maxX - b.minX) * lonScale;
    const mapH = b.maxY - b.minY;
    const padding = 100;
    const w = window.innerWidth - padding * 2;
    const h = window.innerHeight - padding * 2;

    const initialScale = Math.min(w / mapW, h / mapH);
    transform.current.scale = initialScale;
    transform.current.offsetX = (window.innerWidth - mapW * initialScale) / 2;
    transform.current.offsetY = (window.innerHeight - mapH * initialScale) / 2;
  }, []);

  const findNearestNode = (lng: number, lat: number) => {
    if (!data) return null;
    let minDist = Infinity;
    let nearest = null;
    for (const [id, [nodeLng, nodeLat]] of Object.entries(data.nodes)) {
      const d = (lng - nodeLng) ** 2 + (lat - nodeLat) ** 2;
      if (d < minDist) {
        minDist = d;
        nearest = id;
      }
    }
    return nearest;
  };

  const findShortestPath = (startNode: string, endNode: string): [number, number][] => {
    if (!data) return [];

    // Build adjacency list and edge lookup
    const adj: Record<string, { node: string, length: number }[]> = {};
    const edgeLookup: Record<string, number[][]> = {}; // "u-v" -> coords

    data.edges.forEach(e => {
      if (!adj[e.u]) adj[e.u] = [];
      adj[e.u].push({ node: e.v, length: e.length });
      edgeLookup[`${e.u}-${e.v}`] = e.coords;

      // Bidirectional
      if (!adj[e.v]) adj[e.v] = [];
      adj[e.v].push({ node: e.u, length: e.length });
      edgeLookup[`${e.v}-${e.u}`] = [...e.coords].reverse(); // Reverse for opposite direction
    });

    // Dijkstra
    const distances: Record<string, number> = {};
    const previous: Record<string, string | null> = {};
    const queue = new Set<string>();

    Object.keys(data.nodes).forEach(node => {
      distances[node] = Infinity;
      previous[node] = null;
      queue.add(node);
    });

    distances[startNode] = 0;

    while (queue.size > 0) {
      let u = null;
      for (const node of queue) {
        if (u === null || distances[node] < distances[u]) u = node;
      }

      if (u === null || distances[u] === Infinity || u === endNode) break;
      queue.delete(u);

      if (adj[u]) {
        for (const neighbor of adj[u]) {
          if (!queue.has(neighbor.node)) continue;
          const alt = distances[u] + neighbor.length;
          if (alt < distances[neighbor.node]) {
            distances[neighbor.node] = alt;
            previous[neighbor.node] = u;
          }
        }
      }
    }

    // Reconstruct path as node sequence
    const nodePath: string[] = [];
    let curr: string | null = endNode;
    while (curr !== null) {
      nodePath.unshift(curr);
      curr = previous[curr];
    }

    if (nodePath.length < 2) return [];

    // Expand to full waypoint list with edge geometry
    const waypoints: [number, number][] = [];
    for (let i = 0; i < nodePath.length - 1; i++) {
      const from = nodePath[i];
      const to = nodePath[i + 1];
      const edgeKey = `${from}-${to}`;
      const coords = edgeLookup[edgeKey] || [data.nodes[from], data.nodes[to]];

      // Skip first point on subsequent edges to avoid duplicates
      const startIdx = i === 0 ? 0 : 1;
      for (let j = startIdx; j < coords.length; j++) {
        waypoints.push([coords[j][0], coords[j][1]]);
      }
    }

    return waypoints;
  };

  const loadCity = useCallback((cityName: keyof typeof CITIES) => {
    setLoading(true);
    fetch(`/data/${CITIES[cityName]}`)
      .then((res) => res.json())
      .then((json: GraphData) => {
        setData(json);
        calculateBounds(json);
        resetView();

        const firstNodeId = Object.keys(json.nodes)[0];
        const [lng, lat] = json.nodes[firstNodeId];
        vehicleRef.current.pos = [lng, lat];
        vehicleRef.current.currentNode = firstNodeId;
        vehicleRef.current.waypoints = [];
        vehicleRef.current.target = null;

        setLoading(false);
      });
  }, [resetView]);

  useEffect(() => {
    loadCity(settings.current.selectedCity);
  }, [loadCity]);

  useEffect(() => {
    if (!data || !canvasRef.current) return;

    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    if (!guiRef.current) {
      const gui = new GUI({ title: "Traffic AI" });
      guiRef.current = gui;
      gui.add(settings.current, "selectedCity", Object.keys(CITIES)).name("City").onChange(loadCity);
      gui.add(settings.current, "lineWidth", 0.1, 5).name("Road Width");
      gui.addColor(settings.current, "vehicleColor").name("Vehicle");
      gui.add(settings.current, "speed", 0.001, 0.05).name("Speed");
      gui.add({ reset: resetView }, "reset").name("Center View");

      const style = document.createElement('style');
      style.innerHTML = `.lil-gui.root { position: absolute !important; bottom: 20px !important; left: 20px !important; top: auto !important; right: auto !important; }`;
      document.head.appendChild(style);
    }

    const resize = () => {
      canvas.width = window.innerWidth * window.devicePixelRatio;
      canvas.height = window.innerHeight * window.devicePixelRatio;
      canvas.style.width = `${window.innerWidth}px`;
      canvas.style.height = `${window.innerHeight}px`;
      ctx.scale(window.devicePixelRatio, window.devicePixelRatio);
    };

    const handleClick = (e: MouseEvent) => {
      if (mouseState.current.isDragging) return;

      const [lng, lat] = unproject(e.clientX, e.clientY);
      const targetNode = findNearestNode(lng, lat);

      // Calculate start node from vehicle's current position to avoid backtracking
      const vehicleLat = vehicleRef.current.pos[1];
      const vehicleLng = vehicleRef.current.pos[0];
      const startNode = findNearestNode(vehicleLng, vehicleLat);

      if (targetNode && startNode && targetNode !== startNode) {
        const path = findShortestPath(startNode, targetNode);
        if (path.length > 0) {
          // Set target to the actual node position (on the street)
          const targetCoords = data!.nodes[targetNode];
          vehicleRef.current.target = [targetCoords[0], targetCoords[1]];
          vehicleRef.current.waypoints = path;
          // Sync current node for future clicks
          vehicleRef.current.currentNode = startNode;
        }
      }
    };

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * 0.001);
      transform.current.offsetX = e.clientX - (e.clientX - transform.current.offsetX) * factor;
      transform.current.offsetY = e.clientY - (e.clientY - transform.current.offsetY) * factor;
      transform.current.scale *= factor;
    };

    const draw = () => {
      if (!ctx || !data) return;

      // Update Vehicle with fixed speed (using real distance units)
      const SPEED_DEGREES_PER_FRAME = settings.current.speed * 0.0001; // Consistent per-frame movement
      if (vehicleRef.current.waypoints.length > 0) {
        let moveBudget = SPEED_DEGREES_PER_FRAME;
        const lonScale = getLonScale();

        while (moveBudget > 0 && vehicleRef.current.waypoints.length > 0) {
          const targetCoords = vehicleRef.current.waypoints[0];
          const [vx, vy] = vehicleRef.current.pos;

          const dx = targetCoords[0] - vx;
          const dy = targetCoords[1] - vy;

          // Physical distance approximation considering projection
          const dist = Math.sqrt((dx * lonScale) ** 2 + dy ** 2);

          if (dist <= moveBudget) {
            // Reached waypoint, snap and continue with remaining budget
            vehicleRef.current.pos = [targetCoords[0], targetCoords[1]];
            vehicleRef.current.waypoints.shift();
            moveBudget -= dist;

            // If we have a next waypoint, update angle to face it immediately
            if (vehicleRef.current.waypoints.length > 0) {
              const nextCoords = vehicleRef.current.waypoints[0];
              const ndx = nextCoords[0] - targetCoords[0];
              const ndy = nextCoords[1] - targetCoords[1];
              vehicleRef.current.angle = Math.atan2(-ndy, ndx * lonScale);
            }

          } else {
            // Move towards target
            const ratio = moveBudget / dist;
            vehicleRef.current.pos[0] += dx * ratio;
            vehicleRef.current.pos[1] += dy * ratio;

            // Update angle
            vehicleRef.current.angle = Math.atan2(-dy, dx * lonScale);

            moveBudget = 0; // Budget consumed
          }
        }
      }

      ctx.fillStyle = settings.current.backgroundColor;
      ctx.fillRect(0, 0, window.innerWidth, window.innerHeight);

      // Draw Roads
      ctx.strokeStyle = settings.current.lineColor;
      ctx.lineWidth = settings.current.lineWidth;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.globalAlpha = 1;

      data.edges.forEach(edge => {
        ctx.beginPath();
        edge.coords.forEach((p, i) => {
          const [x, y] = project(p[0], p[1]);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
      });

      // Draw Current Path Highlight
      if (vehicleRef.current.waypoints.length > 0) {
        ctx.beginPath();

        // Start from vehicle's current position
        const [startX, startY] = project(vehicleRef.current.pos[0], vehicleRef.current.pos[1]);
        ctx.moveTo(startX, startY);

        // Draw through all remaining waypoints
        vehicleRef.current.waypoints.forEach(wp => {
          const [x, y] = project(wp[0], wp[1]);
          ctx.lineTo(x, y);
        });

        ctx.strokeStyle = "#22d3ee"; // Cyan highlight
        ctx.lineWidth = settings.current.lineWidth + 2;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.globalAlpha = 0.8;
        ctx.stroke();

        // Reset alpha
        ctx.globalAlpha = 1;
      }

      // Draw Hovered Intersection Highlight
      if (mouseState.current.hoveredNode && data.nodes[mouseState.current.hoveredNode]) {
        const hoverCoords = data.nodes[mouseState.current.hoveredNode];
        const [hx, hy] = project(hoverCoords[0], hoverCoords[1]);

        // Outer glow ring
        ctx.beginPath();
        ctx.arc(hx, hy, 12, 0, Math.PI * 2);
        ctx.strokeStyle = "rgba(59, 130, 246, 0.4)";
        ctx.lineWidth = 3;
        ctx.stroke();

        // Inner highlight dot
        ctx.beginPath();
        ctx.arc(hx, hy, 5, 0, Math.PI * 2);
        ctx.fillStyle = "#3b82f6";
        ctx.fill();
        ctx.strokeStyle = "white";
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }

      // Draw Target
      if (vehicleRef.current.target) {
        const [tx, ty] = project(vehicleRef.current.target[0], vehicleRef.current.target[1]);
        ctx.fillStyle = settings.current.targetColor;
        ctx.beginPath();
        ctx.arc(tx, ty, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "white";
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      // Draw Vehicle (Arrow)
      const [vx, vy] = project(vehicleRef.current.pos[0], vehicleRef.current.pos[1]);
      ctx.save();
      ctx.translate(vx, vy);
      ctx.rotate(vehicleRef.current.angle); // Adjusted for canvas rotation

      ctx.fillStyle = settings.current.vehicleColor;
      ctx.beginPath();
      ctx.moveTo(8, 0);
      ctx.lineTo(-6, -6);
      ctx.lineTo(-2, 0);
      ctx.lineTo(-6, 6);
      ctx.closePath();
      ctx.fill();

      // Glow effect
      ctx.shadowBlur = 10;
      ctx.shadowColor = settings.current.vehicleColor;
      ctx.stroke();
      ctx.restore();

      requestAnimationFrame(draw);
    };

    window.addEventListener("resize", resize);
    canvas.addEventListener("click", handleClick);
    canvas.addEventListener("wheel", handleWheel, { passive: false });

    // Drag Pan
    const handleMouseDown = (e: MouseEvent) => { mouseState.current.isDragging = false; mouseState.current.lastX = e.clientX; mouseState.current.lastY = e.clientY; };
    const handleMouseMove = (e: MouseEvent) => {
      const dx = e.clientX - mouseState.current.lastX;
      const dy = e.clientY - mouseState.current.lastY;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) {
        mouseState.current.isDragging = true;
        if (e.buttons === 1) {
          transform.current.offsetX += dx;
          transform.current.offsetY += dy;
        }
      }
      mouseState.current.lastX = e.clientX;
      mouseState.current.lastY = e.clientY;

      // Update hovered node for highlight
      const [lng, lat] = unproject(e.clientX, e.clientY);
      mouseState.current.hoveredNode = findNearestNode(lng, lat);
    };
    canvas.addEventListener("mousedown", handleMouseDown);
    window.addEventListener("mousemove", handleMouseMove);

    resize();
    const animId = requestAnimationFrame(draw);

    return () => {
      window.removeEventListener("resize", resize);
      canvas.removeEventListener("click", handleClick);
      canvas.removeEventListener("wheel", handleWheel);
      canvas.removeEventListener("mousedown", handleMouseDown);
      window.removeEventListener("mousemove", handleMouseMove);
      cancelAnimationFrame(animId);
    };
  }, [data, loadCity, resetView, project, unproject]);

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-slate-950 font-sans">
      <canvas ref={canvasRef} className="block h-full w-full cursor-crosshair" />

      <div className="pointer-events-none absolute top-12 left-12 flex flex-col gap-3">
        <div className="flex items-center gap-3">
          <div className="h-0.5 w-12 bg-emerald-500" />
          <span className="text-xs font-bold tracking-[0.3em] text-emerald-500 uppercase">
            Traffic AI Simulation
          </span>
        </div>
        <h1 className="text-6xl font-black tracking-tighter text-white sm:text-7xl lg:text-8xl uppercase">
          {settings.current.selectedCity}<span className="text-emerald-500">.</span>
        </h1>
        <div className="flex flex-col gap-1">
          <p className="text-lg font-medium tracking-tight text-slate-400">
            Pathfinding & Network Navigation
          </p>
          <div className="flex items-center gap-4 text-[10px] font-mono tracking-widest text-slate-600 uppercase">
            <span>{loading ? "PROCESSING GRAPH..." : "SYSTEM READY"}</span>
            <span className="h-1 w-1 rounded-full bg-slate-800" />
            <span className="text-slate-500">Click to set target • Scroll to zoom</span>
          </div>
        </div>
      </div>

      <div className="pointer-events-none absolute bottom-12 right-12 text-right">
        <p className="text-[10px] font-mono tracking-widest text-slate-500 uppercase">
          Autonomous Vehicle v1.0
        </p>
      </div>

      {loading && (
        <div className="absolute inset-0 flex items-center justify-center bg-slate-950/80 backdrop-blur-xl">
          <div className="flex flex-col items-center gap-6 text-center">
            <div className="h-12 w-12 animate-spin rounded-full border-4 border-emerald-500 border-t-transparent" />
            <div>
              <p className="text-xs font-black tracking-[0.5em] text-white uppercase opacity-70">
                Building Road Network
              </p>
              <p className="mt-2 text-[10px] text-slate-500 uppercase tracking-widest">Calculating Intersections and Connectivity</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
