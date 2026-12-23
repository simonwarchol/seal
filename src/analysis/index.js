import { getDatasetConfig } from "../config/datasets.js";
import { compareSets, findNeighborhood, parseId, summarizeSelection } from "./compute.js";
import { loadDataset } from "./dataset.js";

// Set summaries, neighborhoods and set comparisons. The Jupyter widget passes a
// `serverUrl` and uses its Python server (seal_widget/main.py); the web app has
// no server and computes the same results in the browser.

function tablesFor(datasetId) {
  return loadDataset(getDatasetConfig(datasetId));
}

// Starts downloading a dataset's tables so the first selection is quick.
export function preloadDataset(datasetId) {
  return tablesFor(datasetId);
}

async function callServer(serverUrl, endpoint, datasetId, body) {
  const response = await fetch(`${serverUrl}/${endpoint}/${datasetId}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(`${endpoint} request failed (${response.status} ${response.statusText})`);
  }
  const { data } = await response.json();
  return data;
}

export async function requestSelection({ datasetId, serverUrl, body }) {
  if (serverUrl) return callServer(serverUrl, "selection", datasetId, body);
  return summarizeSelection(await tablesFor(datasetId), body.set.map(parseId));
}

export async function requestNeighborhood({ datasetId, serverUrl, body }) {
  if (serverUrl) return callServer(serverUrl, "neighborhood", datasetId, body);
  return findNeighborhood(await tablesFor(datasetId), body);
}

export async function requestSetCompare({ datasetId, serverUrl, body }) {
  if (serverUrl) return callServer(serverUrl, "set-compare", datasetId, body);
  return compareSets(await tablesFor(datasetId), body);
}
