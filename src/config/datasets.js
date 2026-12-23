// Each dataset is a folder of files in the seal-vis S3 bucket (see the README's
// "Data format" section).
export const DATA_BASE_URL = "https://seal-vis.s3.us-east-1.amazonaws.com";

export function getDatasetConfig(datasetId) {
  const baseUrl = `${DATA_BASE_URL}/${datasetId}`;
  return {
    embeddingImageUrl: `${baseUrl}/hybrid.ome.tif`,
    embeddingSegmentationUrl: `${baseUrl}/hybrid.mask.ome.tif`,
    parquetUrl: `${baseUrl}/df.parquet`,
    csvUrl: `${baseUrl}/df.csv`,
    clusterColumns: ["cluster"],
    imageUrl: `${baseUrl}/image.ome.tif`,
    segmentationUrl: `${baseUrl}/image.mask.ome.tif`,
    contourUrl: `${baseUrl}/contour.json`,
    shapUrl: `${baseUrl}/shap.parquet`
  };
}
