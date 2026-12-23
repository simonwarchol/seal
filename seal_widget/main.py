from fastapi import FastAPI, HTTPException, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
import uvicorn
from tqdm import tqdm
from PIL import Image
from pydantic import BaseModel
from fastapi.responses import FileResponse
from scipy.spatial import KDTree
from matplotlib import pyplot as plt
from scipy.spatial import ConvexHull
from typing import List, Dict, Any, Optional
import numpy as np
import pandas as pd
from scipy.spatial import cKDTree
import os
import requests
import pickle
import hashlib
import tifffile as tf
from sklearn.ensemble import RandomForestClassifier
from sklearn.inspection import permutation_importance
from sklearn.model_selection import train_test_split

# from line_profiler_pycharm import profile
from pathlib import Path

from fastapi.responses import RedirectResponse

# Determine if running in Docker or locally
def get_data_base_path():
    """Get the appropriate data base path based on environment."""
    if os.path.exists("/app"):  # Running in Docker
        return "/app/data"
    else:  # Running locally
        return "/Users/swarchol/Research/seal/data"

app = FastAPI()
origins = ["*"]

app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["*"],
    max_age=3600,
)

# Initialize global variables
CURRENT_DATASET = {
    "name": None,
    "csv_df": None,
    "summary": None,
    "shap_store": None,
    "contour_lines": None,
    "spatial_tree": None,  # KD-tree for spatial coordinates
    "embedding_tree": None,  # KD-tree for UMAP coordinates
    "paths": None,
}


def get_dataset_paths(
    dataset_name: str,
    local_base: str = None,
    head_timeout: float = 3.0,
    check_files: tuple[str, ...] = (
        "df.parquet",
    ),  # minimal probe; add more if you want stricter validation
):
    if local_base is None:
        local_base = get_data_base_path()
    """
    Return paths for a given dataset.
    Tries public S3 first: https://seal-vis.s3.us-east-1.amazonaws.com/{dataset_name}
    If the remote check fails, falls back to the legacy local layout.
    """
    base_url = f"https://seal-vis.s3.us-east-1.amazonaws.com/{dataset_name}"

    # Remote layout (shared by all known remote datasets)
    remote = {
        "csv_path": f"{base_url}/df.parquet",
        "set_csv_path": None,
        "parquet_path": f"{base_url}/df.parquet",
        "image_path": f"{base_url}/image.ome.tif",
        "segmentation_path": f"{base_url}/mask.ome.tif",
        "embedding_image_path": f"{base_url}/hybrid.ome.tif",
        "embedding_segmentation_path": f"{base_url}/hybrid-mask.ome.tif",
        "shap_path": f"{base_url}/shap.parquet",
    }

    # Probe remote existence (HEAD a small set of canonical files)
    try:
        ok = True
        for fname in check_files:
            url = f"{base_url}/{fname}"
            r = requests.head(url, timeout=head_timeout, allow_redirects=True)
            if r.status_code != 200:
                ok = False
                break
        if ok:
            return remote
    except requests.RequestException:
        pass

    # Legacy local fallback layout (matches your original else: branch exactly)
    base_path = os.path.join(local_base, dataset_name)
    local = {
        "csv_path": f"{base_path}/updated.csv",
        "set_csv_path": None,
        "parquet_path": None,
        "image_path": f"{base_path}/image.ome.tif",
        "segmentation_path": f"{base_path}/segmentation.ome.tif",
        "embedding_image_path": f"{base_path}/hybrid.ome.tif",
        "embedding_segmentation_path": f"{base_path}/hybrid-mask.ome.tif",
        "shap_path": f"{base_path}/shap.parquet",
    }
    return local


def load_dataset(dataset_name, df=None, shap_path=None):
    """Load a specific dataset, replacing any currently loaded dataset.

    df and shap_path, when given, replace the cell table and SHAP file found
    from the dataset name."""
    global CURRENT_DATASET

    # If the requested dataset is already loaded, return
    if CURRENT_DATASET["name"] == dataset_name:
        return CURRENT_DATASET

    # Clear current dataset from memory
    CURRENT_DATASET = {
        "name": None,
        "csv_df": None,
        "summary": None,
        "shap_store": None,
        "spatial_tree": None,
        "embedding_tree": None,
        "paths": None,
    }

    print("dataset_name", dataset_name)
    paths = get_dataset_paths(dataset_name)

    # Load the data
    if df is not None:
        CURRENT_DATASET["csv_df"] = df
    elif paths["parquet_path"]:
        CURRENT_DATASET["csv_df"] = pd.read_parquet(paths["parquet_path"])
    elif paths["csv_path"].endswith(".csv"):
        CURRENT_DATASET["csv_df"] = pd.read_csv(paths["csv_path"])
    else:
        raise ValueError("Invalid file format")

    # Calculate features and summary
    potential_features = get_potential_features(CURRENT_DATASET["csv_df"])
    mean_features = CURRENT_DATASET["csv_df"][potential_features].mean()

    summary = {
        "embedding_ranges": [
            [
                float(CURRENT_DATASET["csv_df"]["UMAP_X"].min()),
                float(CURRENT_DATASET["csv_df"]["UMAP_X"].max()),
            ],
            [
                float(CURRENT_DATASET["csv_df"]["UMAP_Y"].min()),
                float(CURRENT_DATASET["csv_df"]["UMAP_Y"].max()),
            ],
        ],
        "spatial_ranges": [
            [
                float(CURRENT_DATASET["csv_df"]["X_centroid"].min()),
                float(CURRENT_DATASET["csv_df"]["X_centroid"].max()),
            ],
            [
                float(CURRENT_DATASET["csv_df"]["Y_centroid"].min()),
                float(CURRENT_DATASET["csv_df"]["Y_centroid"].max()),
            ],
        ],
        "embedding_subsample": CURRENT_DATASET["csv_df"][["UMAP_X", "UMAP_Y"]]
        .values[
            np.random.choice(
                CURRENT_DATASET["csv_df"].shape[0],
                min(1000, CURRENT_DATASET["csv_df"].shape[0]),
                replace=False,
            )
        ]
        .tolist(),
        "spatial_subsample": CURRENT_DATASET["csv_df"][["X_centroid", "Y_centroid"]]
        .values[
            np.random.choice(
                CURRENT_DATASET["csv_df"].shape[0],
                min(1000, CURRENT_DATASET["csv_df"].shape[0]),
                replace=False,
            )
        ]
        .tolist(),
        "global_mean_features": mean_features.to_dict(),
    }

    try:
        shap_store = pd.read_parquet(shap_path or paths["shap_path"])
    except:
        data_base = get_data_base_path()
        shap_store = np.load(
            f"{data_base}/{dataset_name}.shap.npy"
        )

    # Update CURRENT_DATASET
    CURRENT_DATASET.update(
        {
            "name": dataset_name,
            "summary": summary,
            "shap_store": shap_store,
            "paths": paths,
            "spatial_tree": cKDTree(
                CURRENT_DATASET["csv_df"][["X_centroid", "Y_centroid"]].values
            ),
            "embedding_tree": cKDTree(
                CURRENT_DATASET["csv_df"][["UMAP_X", "UMAP_Y"]].values
            ),
        }
    )

    return CURRENT_DATASET


def get_potential_features(df):
    # Check which of the potential features are in the csv_df
    all_features = [
        "ELANE",
        "CD57",
        "CD45",
        "CD11B",
        "SMA",
        "CD16",
        "ECAD",
        "FOXP3",
        "NCAM",
        "anti_CD3",
        "anti_CD45RO",
        "Keratin_570",
        "aSMA_660",
        "CD4_488",
        "CD45_PE",
        "PD1_647",
        "CD20_488",
        "CD68_555",
        "CD8a_660",
        "CD163_488",
        "FOXP3_570",
        "PDL1_647",
        "Ecad_488",
        "Vimentin_555",
        "CDX2_647",
        "LaminABC_488",
        "Desmin_555",
        "CD31_647",
        "PCNA_488",
        "CollagenIV_647",
        "CD3",
        "CD45RO",
        "Pan-cytokeratin",
        "Aortic smooth muscle actin",
        "CD4",
        "CD45",
        "PD-1",
        "CD20",
        "CD68",
        "CD8a",
        "CD163",
        "FOXP3",
        "PD-L1",
        "E-cadherin",
        "Vimentin",
        "CDX-2",
        "Lamin-A/B/C",
        "Desmin",
        "CD31",
        "PCNA",
        "Collagen",
        "DNA",
        "DNA (2)",
        "DNA (3)",
        "CD3",
        "CD45RO",
        "DNA (4)",
        "Pan-cytokeratin",
        "Aortic smooth muscle actin",
        "DNA (5)",
        "CD4",
        "CD45",
        "PD-1",
        "DNA (6)",
        "CD20",
        "CD68",
        "CD8a",
        "DNA (7)",
        "CD163",
        "FOXP3",
        "PD-L1",
        "DNA (8)",
        "E-cadherin",
        "Vimentin",
        "CDX-2",
        "DNA (9)",
        "Lamin-A/B/C",
        "Desmin",
        "CD31",
        "DNA (10)",
        "PCNA",
        "Collagen",
        "u",
        "g",
        "r",
        "i",
        "z",
        "JPG_R",
        "JPG_G",
        "JPG_B" "DNA1",
        "AF1",
        "CD31",
        "Ki67",
        "CD68",
        "CD163",
        "CD20",
        "CD4",
        "CD8a",
        "CD11c",
        "PDL1",
        "CD3e",
        "ECAD",
        "PD1",
        "FOXP3",
        "CD45",
        "SOX10",
        "pH3",
        "u",
        "g",
        "r",
        "i",
        "z",
        # "petroRad_r",  # Petrosian radius in the r-band – an estimate of the size of an object (usually a galaxy).
        #  Probability the object is a point source (i.e., star-like) based on shape. High values suggest stars, while extended objects (like galaxies) have lower values.
        "cz",
        "extinction_r",
        "airmass_r",
        "mCr4_r",
        "CD11B",
        "CD16",
        "CD45",
        "CD57",
        "DNA_6",
        "DNA_7",
        "DNA_8",
        "ECAD",
        "ELANE",
        "FOXP3",
        "NCAM",
        "SMA",
    ]

    all_features = list(set(all_features))
    potential_features = [feature for feature in all_features if feature in df.columns]
    return sorted(potential_features)


@app.get("/")
def read_root():
    return {"Hello": "Seal"}


class SelectionIDs(BaseModel):
    ids: List[List[Optional[Any]]]  #


class SelectionSet(BaseModel):
    name: str
    path: List[str]
    set: List[
        List[Optional[Any]]
    ]  # Assuming the inner lists can contain any type, including None
    mode: Optional[str] = "knn"  # 'knn' or 'distance'
    knn: Optional[int] = 10
    radius: Optional[float] = 50.0
    coordinate_space: Optional[str] = "spatial"  # 'spatial' or 'embedding'


class CompareSet(BaseModel):
    sets: List[Dict[str, Any]]  # List of objects containing path and selection_ids


class SelectionGroup(BaseModel):
    name: str
    children: List[SelectionSet]


class SelectionData(BaseModel):
    sets: List[SelectionGroup]


def parse_id(_id):
    # If _id is already an integer, return it directly
    if isinstance(_id, int):
        return _id
    # If _id is a list/tuple, handle nested structure
    if isinstance(_id, (list, tuple)):
        # Handle first element being a list/tuple
        if isinstance(_id[0], (list, tuple)):
            return int(_id[0][0])
        # Handle first element being an integer
        return int(_id[0])
    # If we get here, we have an unexpected input
    raise ValueError(f"Unexpected ID format: {_id}")


def process_selection(selection_ids):
    """Process selection using current dataset"""
    selected_rows = CURRENT_DATASET["csv_df"][
        CURRENT_DATASET["csv_df"]["CellID"].isin(selection_ids)
    ]
    selected_indices = selected_rows.index.tolist()

    # Convert numpy values to Python native types
    # shap iloc
    absolute_shap_sums = (
        CURRENT_DATASET["shap_store"].iloc[selected_indices].mean(axis=0)
    )
    feat_imp = absolute_shap_sums.to_dict()
    # Create list of key,value sorted by key
    feat_imp = sorted(feat_imp.items(), key=lambda item: item[1], reverse=True)

    # Calculate per-feature density histograms for feature importance
    feat_imp_density = {}
    for feature, value in feat_imp:
        # Get all SHAP values for this feature from the selection
        feature_values = (
            CURRENT_DATASET["shap_store"].iloc[selected_indices][feature].values
        )
        # Replace infinite values with NaN
        feature_values = np.nan_to_num(
            feature_values, nan=np.nan, posinf=np.nan, neginf=np.nan
        )
        # Calculate histogram using min-max range
        min_val = np.nanmin(feature_values)
        max_val = np.nanmax(feature_values)
        if min_val == max_val or np.isnan(min_val) or np.isnan(max_val):
            # Handle edge case where all values are the same or invalid
            feat_imp_density[feature] = {
                "counts": [0] * 20,
                "bins": list(range(21)),  # 20 bins needs 21 edges
                "min": 0,
                "max": 0,
            }
        else:
            hist, bins = np.histogram(
                feature_values, bins=20, range=(min_val, max_val), density=True
            )
            # Replace any NaN or infinite values in histogram with 0
            hist = np.nan_to_num(hist, nan=0.0, posinf=0.0, neginf=0.0)
            feat_imp_density[feature] = {
                "counts": hist.tolist(),
                "bins": bins.tolist(),
                "min": float(min_val),
                "max": float(max_val),
            }

    potential_features = CURRENT_DATASET["shap_store"].columns.tolist()

    # Convert numpy arrays to Python lists
    embedding_coordinates = selected_rows[["UMAP_X", "UMAP_Y"]].values.tolist()
    spatial_coordinates = selected_rows[["X_centroid", "Y_centroid"]].values.tolist()

    # Process coordinates expects numpy arrays
    hull_results = process_coordinates(
        np.array(spatial_coordinates), np.array(embedding_coordinates)
    )

    # Downsample if needed
    if len(embedding_coordinates) > 500:
        indices = np.random.choice(len(embedding_coordinates), 500, replace=False)
        embedding_coordinates = [embedding_coordinates[i] for i in indices]
        spatial_coordinates = [spatial_coordinates[i] for i in indices]

    selection_mean_features = selected_rows[potential_features].mean().to_dict()
    normalized_occurrence = {}
    occurrence_density = {}

    for feature in potential_features:
        if (
            pd.isna(selection_mean_features[feature])
            or pd.isna(CURRENT_DATASET["summary"]["global_mean_features"][feature])
            or CURRENT_DATASET["summary"]["global_mean_features"][feature] == 0
            or np.isnan(selection_mean_features[feature])
            or np.isnan(CURRENT_DATASET["summary"]["global_mean_features"][feature])
        ):
            normalized_occurrence[feature] = 0
            # For invalid features, create empty density data
            occurrence_density[feature] = {
                "counts": [0] * 20,
                "bins": list(range(21)),  # 20 bins needs 21 edges
                "min": 0,
                "max": 0,
            }
        else:
            # Calculate normalized occurrence using the mean value
            selection_val = selection_mean_features[feature]
            global_val = CURRENT_DATASET["summary"]["global_mean_features"][feature]

            if selection_val >= global_val:
                normalized_occurrence[feature] = min(
                    1, (selection_val - global_val) / global_val
                )
            else:
                normalized_occurrence[feature] = max(
                    -1, (selection_val - global_val) / global_val
                )

            # Handle any NaN results from the calculation
            if np.isnan(normalized_occurrence[feature]):
                normalized_occurrence[feature] = 0

            # Calculate density histogram using raw feature values
            feature_values = selected_rows[feature].values
            # Replace infinite values with NaN
            feature_values = np.nan_to_num(
                feature_values, nan=np.nan, posinf=np.nan, neginf=np.nan
            )

            # Calculate histogram using min-max range of raw values
            min_val = np.nanmin(feature_values)
            max_val = np.nanmax(feature_values)

            if min_val == max_val or np.isnan(min_val) or np.isnan(max_val):
                # Handle edge case where all values are the same or invalid
                occurrence_density[feature] = {
                    "counts": [0] * 20,
                    "bins": list(range(21)),  # 20 bins needs 21 edges
                    "min": 0,
                    "max": 0,
                }
            else:
                hist, bins = np.histogram(
                    feature_values[~np.isnan(feature_values)],
                    bins=20,
                    range=(min_val, max_val),
                    density=True,
                )
                # Replace any NaN or infinite values in histogram with 0
                hist = np.nan_to_num(hist, nan=0.0, posinf=0.0, neginf=0.0)
                occurrence_density[feature] = {
                    "counts": hist.tolist(),
                    "bins": bins.tolist(),
                    "min": float(min_val),
                    "max": float(max_val),
                }

    return {
        "feat_imp": feat_imp,
        "feat_imp_density": feat_imp_density,
        "hulls": hull_results,
        "spatial_coordinates": spatial_coordinates,
        "embedding_coordinates": embedding_coordinates,
        "summary": CURRENT_DATASET["summary"],
        "selection_mean_features": selection_mean_features,
        "selection_ids": [int(id) for id in selection_ids],
        "normalized_occurrence": normalized_occurrence,
        "occurrence_density": occurrence_density,
    }


def create_cache_key(path: List[str], dataset_name: str) -> str:
    """Create a unique cache key based on selection path and dataset name"""
    # Combine path elements and dataset name to create a unique identifier
    cache_str = f"{dataset_name}_{'_'.join(path)}"
    # Create a hash to handle long paths and special characters
    return hashlib.md5(cache_str.encode()).hexdigest()


def get_cache_filepath(cache_key: str) -> str:
    """Get the full file path for a cache key"""
    cache_dir = "selection_cache"
    os.makedirs(cache_dir, exist_ok=True)
    return os.path.join(cache_dir, f"{cache_key}.pickle")


def load_cached_selection(cache_key: str) -> Optional[Dict]:
    """Load cached selection data if it exists"""
    cache_filepath = get_cache_filepath(cache_key)
    if os.path.exists(cache_filepath):
        try:
            with open(cache_filepath, "rb") as f:
                return pickle.load(f)
        except Exception as e:
            print(f"Error loading cache file {cache_filepath}: {e}")
            # Remove corrupted cache file
            try:
                os.remove(cache_filepath)
            except:
                pass
    return None


def save_cached_selection(cache_key: str, data: Dict) -> None:
    """Save selection data to cache"""
    cache_filepath = get_cache_filepath(cache_key)
    try:
        with open(cache_filepath, "wb") as f:
            pickle.dump(data, f)
    except Exception as e:
        print(f"Error saving cache file {cache_filepath}: {e}")


@app.post("/selection/{dataset_name}")
async def selection(dataset_name: str, selection_data: SelectionSet):
    dataset = load_dataset(dataset_name)

    # Check if this selection should be cached (path[0] is NOT "My Selections")
    should_cache = (
        len(selection_data.path) > 0 and selection_data.path[0] != "My Selections"
    )

    if should_cache:
        # Create cache key and check for existing cached data
        cache_key = create_cache_key(selection_data.path, dataset_name)
        cached_data = load_cached_selection(cache_key)

        if cached_data is not None:
            print(f"Returning cached data for selection: {selection_data.path}")
            return {"message": "Complete", "data": cached_data}

    # Process selection (either not cacheable or not in cache)
    selection_ids = [parse_id(_) for _ in selection_data.set]
    response_data = process_selection(selection_ids)

    # Save to cache if this selection should be cached
    if should_cache:
        print(f"Caching selection data for: {selection_data.path}")
        save_cached_selection(cache_key, response_data)

    return {"message": "Complete", "data": response_data}


@app.post("/set-compare/{dataset_name}")
async def set_compare(dataset_name: str, selection_data: CompareSet):
    dataset = load_dataset(dataset_name)
    # Use CURRENT_DATASET in the existing function logic
    set1_ids = np.array([parse_id(_) for _ in selection_data.sets[0]["selection_ids"]])
    set2_ids = np.array([parse_id(_) for _ in selection_data.sets[1]["selection_ids"]])

    # Calculate basic set operations
    intersection_ids = np.intersect1d(set1_ids, set2_ids)
    union_ids = np.union1d(set1_ids, set2_ids)

    # Calculate derived operations
    a_minus_intersection = np.setdiff1d(set1_ids, intersection_ids)
    b_minus_intersection = np.setdiff1d(set2_ids, intersection_ids)
    symmetric_difference = np.setxor1d(set1_ids, set2_ids)  # (A∪B) - (A∩B)

    # Get universe (all cell IDs)
    universe = np.array(dataset["csv_df"]["CellID"].values)
    complement = np.setdiff1d(universe, union_ids)

    # Initialize results dictionary
    results = {
        "set1_count": len(set1_ids),
        "set2_count": len(set2_ids),
        "operations": {},
    }

    # Add intersection if not empty
    if len(intersection_ids) > 0:
        results["operations"]["intersection"] = {
            "count": len(intersection_ids),
            "data": process_selection(intersection_ids.tolist()),
        }

    # Always include union if it's not empty
    if len(union_ids) > 0:
        results["operations"]["a_plus_b"] = {
            "count": len(union_ids),
            "data": process_selection(union_ids.tolist()),
        }

    # Only include differences if they're not the same as original sets
    if len(a_minus_intersection) > 0 and len(a_minus_intersection) != len(set1_ids):
        results["operations"]["a_minus_intersection"] = {
            "count": len(a_minus_intersection),
            "data": process_selection(a_minus_intersection.tolist()),
        }

    if len(b_minus_intersection) > 0 and len(b_minus_intersection) != len(set2_ids):
        results["operations"]["b_minus_intersection"] = {
            "count": len(b_minus_intersection),
            "data": process_selection(b_minus_intersection.tolist()),
        }

    # Only include symmetric difference if it exists and there's an intersection
    if len(symmetric_difference) > 0 and len(intersection_ids) > 0:
        results["operations"]["a_plus_b_minus_intersection"] = {
            "count": len(symmetric_difference),
            "data": process_selection(symmetric_difference.tolist()),
        }

    if len(complement) > 0:
        results["operations"]["complement"] = {
            "count": len(complement),
            "data": process_selection(complement.tolist()),
        }

    return {"message": "Complete", "data": results}


@app.get("/contours")
async def contours():
    global contour_lines
    return {"message": "Complete", "data": contour_lines}


@app.get("/data/{file_path:path}")
async def serve_data_file(file_path: str):
    """
    Serve files from the /data directory.

    Parameters:
    file_path (str): Path to the file within the data directory

    Returns:
    FileResponse: The requested file if it exists
    """
    # Construct the full path to the file
    data_base = get_data_base_path()
    full_path = os.path.join(data_base, file_path)

    # Check if the file exists
    if not os.path.exists(full_path) or not os.path.isfile(full_path):
        raise HTTPException(status_code=404, detail=f"File {file_path} not found")

    # Return the file
    return FileResponse(full_path)


@app.post("/neighborhood/{dataset_name}")
async def neighbors(dataset_name: str, selection_data: SelectionSet):
    dataset = load_dataset(dataset_name)
    selection_ids = [parse_id(_) for _ in selection_data.set]

    # Determine which tree and coordinates to use based on coordinate_space
    coordinate_space = (
        selection_data.coordinate_space
        if hasattr(selection_data, "coordinate_space")
        else "spatial"
    )

    if coordinate_space == "spatial":
        tree = dataset["spatial_tree"]
        coord_columns = ["X_centroid", "Y_centroid"]
    else:  # embedding
        tree = dataset["embedding_tree"]
        coord_columns = ["UMAP_X", "UMAP_Y"]

    # Ensure the tree exists
    if tree is None:
        tree = cKDTree(dataset["csv_df"][coord_columns].values)
        if coordinate_space == "spatial":
            dataset["spatial_tree"] = tree
        else:
            dataset["embedding_tree"] = tree

    indices = dataset["csv_df"][
        dataset["csv_df"]["CellID"].isin(selection_ids)
    ].index.values
    points = dataset["csv_df"].iloc[indices][coord_columns].values

    # Get mode and parameters from request
    mode = selection_data.mode if hasattr(selection_data, "mode") else "knn"
    knn = selection_data.knn if hasattr(selection_data, "knn") else 10
    radius = selection_data.radius if hasattr(selection_data, "radius") else 50

    if mode == "knn":
        # KNN mode - find k nearest neighbors
        neighbors = tree.query(points, k=knn + 1)  # +1 because first neighbor is self
        neighbor_indices = neighbors[1][:, 1:]  # exclude self from neighbors
        # Flatten and get unique indices
        neighbor_indices = np.unique(neighbor_indices.flatten())
    else:
        # Distance mode - find all points within radius
        neighbors = tree.query_ball_point(points, radius)
        # Flatten and get unique indices
        neighbor_indices = np.unique([idx for sublist in neighbors for idx in sublist])

    neighbor_cellids = dataset["csv_df"].iloc[neighbor_indices]["CellID"].values
    # remove indices that are in selection_ids
    neighbor_cellids = np.setdiff1d(neighbor_cellids, selection_ids)

    response_data = process_selection(neighbor_cellids)
    return {"message": "Complete", "data": response_data}


def calculate_concave_hull(coordinates, length_threshold=50):
    """
    Calculate the concave hull of the given coordinates.

    Parameters:
    coordinates (np.ndarray): Array of shape (n_samples, n_features) containing the coordinates.
    length_threshold (float): Length threshold for the concave hull algorithm.

    Returns:
    np.ndarray: The concave hull points.
    """
    hull_vertices = ConvexHull(coordinates)
    # rreturn the points
    # return area
    return coordinates[hull_vertices.vertices], hull_vertices.volume


def process_coordinates(spatial_coords, embedding_coords, k=100, length_threshold=50):
    """
    Process spatial and embedding coordinates to calculate mean distances and concave hulls.

    Parameters:
    spatial_coords (np.ndarray): Array of shape (n_samples, 2) containing the spatial coordinates.
    embedding_coords (np.ndarray): Array of shape (n_samples, 2) containing the embedding coordinates.
    k (int): Number of nearest neighbors to consider.
    threshold (float): Distance threshold to decide whether to calculate the concave hull.
    length_threshold (float): Length threshold for the concave hull algorithm.

    Returns:
    dict: Dictionary containing the results for spatial and embedding coordinates.
    """
    results = {}

    # Process spatial coordinates
    concave_hull_spatial, spatial_volume = calculate_concave_hull(
        spatial_coords, length_threshold
    )
    results["spatial"] = {
        "concave_hull": concave_hull_spatial.tolist(),
        "volume": spatial_volume,
        "density": len(spatial_coords) / spatial_volume,
        "centroid": np.mean(spatial_coords, axis=0).tolist(),
    }
    concave_hull_embedding, embedding_volume = calculate_concave_hull(
        embedding_coords, length_threshold
    )
    results["embedding"] = {
        "concave_hull": concave_hull_embedding.tolist(),
        "volume": embedding_volume,
        "density": len(embedding_coords) / embedding_volume,
        "centroid": np.mean(embedding_coords, axis=0).tolist(),
    }
    return results


@app.get("/files/image.ome.tif")
async def serve_image():
    global image_path
    if image_path.startswith("http"):
        return RedirectResponse(url=image_path)
    return FileResponse(image_path)


@app.get("/files/embedding_image.ome.tif")
async def serve_embedding_image():
    global embedding_image_path
    if embedding_image_path.startswith("http"):
        return RedirectResponse(url=embedding_image_path)
    return FileResponse(embedding_image_path)


@app.get("/files/embedding_segmentation.ome.tif")
async def serve_embedding_segmentation():
    global embedding_segmentation_path
    if embedding_segmentation_path.startswith("http"):
        return RedirectResponse(url=embedding_segmentation_path)
    return FileResponse(embedding_segmentation_path)


@app.get("/files/segmentation.ome.tif")
async def serve_segmentation():
    global segmentation_path
    if segmentation_path.startswith("http"):
        return RedirectResponse(url=segmentation_path)
    return FileResponse(segmentation_path)


@app.get("/files/csv.csv")
async def serve_csv():
    global csv_path
    if csv_path.startswith("http"):
        return RedirectResponse(url=csv_path)
    return FileResponse(csv_path)


@app.get("/files/set_csv.csv")
async def serve_set_csv():
    global set_csv_path
    if set_csv_path.startswith("http"):
        return RedirectResponse(url=set_csv_path)
    return FileResponse(set_csv_path)


# load()
if __name__ == "__main__":
    #     load()
    uvicorn.run("main:app", host="0.0.0.0", port=8181, reload=True, workers=8)
