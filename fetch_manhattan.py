import osmnx as ox
import pandas as pd
import os

try:
    print("Fetching road network for Manhattan...")
    # Get the graph
    G = ox.graph_from_place("Manhattan, New York, New York, USA", network_type='drive')

    # Convert to GeoDataFrames
    nodes, edges = ox.graph_to_gdfs(G)
    
    print(f"Number of edges: {len(edges)}")
    print(f"Columns in edges: {edges.columns.tolist()}")

    # Select relevant columns to keep file size down
    # geometry is essential for road paths
    # name, highway, length are useful
    keep_cols = ['name', 'highway', 'length', 'oneway', 'geometry']
    # Some columns might not exist if data is sparse, so we verify
    cols_to_keep = [col for col in keep_cols if col in edges.columns]
    
    edges_simplified = edges[cols_to_keep]

    # Convert to GeoJSON
    print("Converting to GeoJSON...")
    # GeoPandas to_json() uses the geometry column
    geojson_str = edges_simplified.to_json()

    # Create public directory if it doesn't exist
    output_dir = "public/data"
    os.makedirs(output_dir, exist_ok=True)
    output_path = os.path.join(output_dir, "manhattan_roads.json")

    with open(output_path, "w") as f:
        f.write(geojson_str)

    print(f"Success! Data saved to {output_path}")

except Exception as e:
    print(f"Error occurred: {e}")
