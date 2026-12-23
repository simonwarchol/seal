import { polygonArea, polygonHull } from "d3";
import Flatbush from "flatbush";
import { emptyHistogram, histogram, nanMean, sampleIndices } from "./stats.js";

// In-browser versions of the server's /selection, /neighborhood and
// /set-compare endpoints (seal_widget/main.py). They return the same JSON
// shapes, so the views work with either.

const MAX_PLOTTED_POINTS = 500;

// Ids arrive as 12, [12, ...] or [[12, ...], ...], like the server's parse_id.
export function parseId(id) {
  return Array.isArray(id) ? parseId(id[0]) : Number(id);
}

// Row numbers of the cells whose CellID is in `ids`, in table order (pandas isin).
function rowsOf(dataset, ids) {
  const wanted = new Set(ids);
  const rows = [];
  for (let row = 0; row < dataset.rowCount; row++) {
    if (wanted.has(dataset.cellIds[row])) rows.push(row);
  }
  return rows;
}

// The server stores the convex hull (scipy ConvexHull) under "concave_hull".
// It failed on fewer than three points or a flat hull; here the hull is null.
function hullSummary(points) {
  const hull = points.length >= 3 ? polygonHull(points) : null;
  const area = hull ? Math.abs(polygonArea(hull)) : 0;
  let sumX = 0;
  let sumY = 0;
  for (const [x, y] of points) {
    sumX += x;
    sumY += y;
  }
  return {
    concave_hull: area > 0 ? hull.map(([x, y]) => [x, y]) : null,
    volume: area,
    density: area > 0 ? points.length / area : 0,
    centroid: [sumX / points.length, sumY / points.length],
  };
}

// Port of process_selection(): feature importance and occurrence of a set of cells.
export function summarizeSelection(dataset, ids) {
  const rows = rowsOf(dataset, ids);
  if (rows.length === 0) {
    throw new Error("None of the selected cells are in this dataset");
  }
  const { features, featureValues, shapValues, summary } = dataset;

  // Importance: mean SHAP value per feature, highest first.
  const featImp = features.map((feature) => [feature, nanMean(shapValues[feature], rows)]);
  featImp.sort((a, b) => b[1] - a[1]);
  const featImpDensity = {};
  for (const [feature] of featImp) {
    featImpDensity[feature] = histogram(shapValues[feature], rows);
  }

  const [spatialX, spatialY] = dataset.coords.spatial;
  const [embeddingX, embeddingY] = dataset.coords.embedding;
  const spatial = rows.map((row) => [spatialX[row], spatialY[row]]);
  const embedding = rows.map((row) => [embeddingX[row], embeddingY[row]]);
  const hulls = { spatial: hullSummary(spatial), embedding: hullSummary(embedding) };

  // Plot at most 500 cells, the same ones in both spaces.
  let spatialCoordinates = spatial;
  let embeddingCoordinates = embedding;
  if (rows.length > MAX_PLOTTED_POINTS) {
    const sample = sampleIndices(rows.length, MAX_PLOTTED_POINTS);
    spatialCoordinates = sample.map((i) => spatial[i]);
    embeddingCoordinates = sample.map((i) => embedding[i]);
  }

  // Occurrence: how far the selection's mean is from the dataset mean, clipped to ±1.
  const selectionMeans = {};
  const normalizedOccurrence = {};
  const occurrenceDensity = {};
  for (const feature of features) {
    const mean = nanMean(featureValues[feature], rows);
    const globalMean = summary.global_mean_features[feature];
    selectionMeans[feature] = mean;
    if (Number.isNaN(mean) || Number.isNaN(globalMean) || globalMean === 0) {
      normalizedOccurrence[feature] = 0;
      occurrenceDensity[feature] = emptyHistogram();
      continue;
    }
    const change = (mean - globalMean) / globalMean;
    const clipped = mean >= globalMean ? Math.min(1, change) : Math.max(-1, change);
    normalizedOccurrence[feature] = Number.isNaN(clipped) ? 0 : clipped;
    occurrenceDensity[feature] = histogram(featureValues[feature], rows);
  }

  return {
    feat_imp: featImp,
    feat_imp_density: featImpDensity,
    hulls,
    spatial_coordinates: spatialCoordinates,
    embedding_coordinates: embeddingCoordinates,
    summary,
    selection_mean_features: selectionMeans,
    selection_ids: [...ids],
    normalized_occurrence: normalizedOccurrence,
    occurrence_density: occurrenceDensity,
  };
}

function nearestNeighborIndex(dataset, space) {
  if (!dataset.indexes[space]) {
    const [xs, ys] = dataset.coords[space];
    const index = new Flatbush(dataset.rowCount);
    for (let row = 0; row < dataset.rowCount; row++) index.add(xs[row], ys[row]);
    index.finish();
    dataset.indexes[space] = index;
  }
  return dataset.indexes[space];
}

// Port of /neighborhood: the `knn` nearest cells to each selected cell (or every
// cell within `radius`), without the selection itself, summarized.
export function findNeighborhood(dataset, { set, mode = "knn", knn, radius, coordinate_space }) {
  const ids = set.map(parseId);
  const space = (coordinate_space ?? "spatial") === "spatial" ? "spatial" : "embedding";
  const k = knn ?? 10;
  const r = radius ?? 50;
  const [xs, ys] = dataset.coords[space];
  const index = nearestNeighborIndex(dataset, space);

  const neighborRows = new Set();
  for (const row of rowsOf(dataset, ids)) {
    const x = xs[row];
    const y = ys[row];
    if (mode === "knn") {
      // The nearest hit is the cell itself; the server dropped it the same way.
      const hits = index.neighbors(x, y, k + 1);
      for (let i = 1; i < hits.length; i++) neighborRows.add(hits[i]);
    } else {
      for (const hit of index.search(x - r, y - r, x + r, y + r)) {
        const dx = xs[hit] - x;
        const dy = ys[hit] - y;
        if (dx * dx + dy * dy <= r * r) neighborRows.add(hit);
      }
    }
  }

  const selected = new Set(ids);
  const neighborIds = [...new Set([...neighborRows].map((row) => dataset.cellIds[row]))]
    .filter((id) => !selected.has(id))
    .sort((a, b) => a - b);
  if (neighborIds.length === 0) {
    throw new Error("No neighbors outside the selection");
  }
  return summarizeSelection(dataset, neighborIds);
}

const ascending = (values) => values.sort((a, b) => a - b);

// Port of /set-compare: set operations between two selections, each summarized.
export function compareSets(dataset, { sets }) {
  const a = sets[0].selection_ids.map(parseId);
  const b = sets[1].selection_ids.map(parseId);
  const setA = new Set(a);
  const setB = new Set(b);

  const intersection = ascending([...setA].filter((id) => setB.has(id)));
  const union = ascending([...new Set([...setA, ...setB])]);
  const onlyA = ascending([...setA].filter((id) => !setB.has(id)));
  const onlyB = ascending([...setB].filter((id) => !setA.has(id)));
  const symmetricDifference = ascending([...onlyA, ...onlyB]);
  const inUnion = new Set(union);
  const complement = ascending([...new Set(dataset.cellIds)].filter((id) => !inUnion.has(id)));

  // Same operations, keys and conditions as the server.
  const operations = {};
  const add = (name, ids) => {
    operations[name] = { count: ids.length, data: summarizeSelection(dataset, ids) };
  };
  if (intersection.length > 0) add("intersection", intersection);
  if (union.length > 0) add("a_plus_b", union);
  if (onlyA.length > 0 && onlyA.length !== a.length) add("a_minus_intersection", onlyA);
  if (onlyB.length > 0 && onlyB.length !== b.length) add("b_minus_intersection", onlyB);
  if (symmetricDifference.length > 0 && intersection.length > 0) {
    add("a_plus_b_minus_intersection", symmetricDifference);
  }
  if (complement.length > 0) add("complement", complement);

  return { set1_count: a.length, set2_count: b.length, operations };
}
