import osmnx as ox
import json
import os
import sys

def fetch_city(city_query, output_path):
    print(f"Fetching data for {city_query}...")
    try:
        # Geocode the location
        if "," in city_query and any(c.isdigit() for c in city_query):
            try:
                parts = city_query.split(",")
                lat, lon = float(parts[0]), float(parts[1])
                print(f"Using coordinates: {lat}, {lon}")
                G = ox.graph_from_point((lat, lon), dist=3000, network_type='drive')
            except ValueError:
                G = ox.graph_from_place(city_query, network_type='drive')
        else:
            G = ox.graph_from_place(city_query, network_type='drive')
        
        print("Graph loaded. Processing data structure...")
        
        # We want a format optimized for pathfinding and rendering
        # nodes: { id: [x, y] }
        # edges: [ { u, v, coords: [[x,y], ...], length } ]
        
        nodes_data = {}
        for node_id, data in G.nodes(data=True):
            nodes_data[str(node_id)] = [data['x'], data['y']]
            
        edges_data = []
        for u, v, k, data in G.edges(data=True, keys=True):
            edge = {
                "u": str(u),
                "v": str(v),
                "length": data.get('length', 0),
            }
            if 'geometry' in data:
                # Convert shapely LineString to list of coordinates
                edge["coords"] = list(data['geometry'].coords)
            else:
                # Fallback to straight line between nodes
                edge["coords"] = [nodes_data[str(u)], nodes_data[str(v)]]
            
            edges_data.append(edge)
            
        final_data = {
            "nodes": nodes_data,
            "edges": edges_data
        }
        
        # Ensure directory exists
        os.makedirs(os.path.dirname(output_path), exist_ok=True)
        
        with open(output_path, 'w') as f:
            json.dump(final_data, f)
        
        print(f"Successfully saved {len(nodes_data)} nodes and {len(edges_data)} edges to {output_path}")
        
    except Exception as e:
        print(f"Error: {e}")
        # Print traceback for debugging
        import traceback
        traceback.print_exc()
        sys.exit(1)

if __name__ == "__main__":
    city = sys.argv[1] if len(sys.argv) > 1 else "City of London, England"
    safe_name = city.lower().replace(",", "").replace(" ", "_")
    
    # Handle specific hardcoded names if they were already used
    if "18.96" in city: safe_name = "mumbai_india"
    if "manhattan" in city.lower(): safe_name = "manhattan_new_york_usa"
    if "city_of_london" in city.lower(): safe_name = "city_of_london_england"

    out = os.path.join("public", "data", f"{safe_name}.json")
    fetch_city(city, out)
