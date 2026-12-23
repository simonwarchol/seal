// Each dataset is a folder of files in the seal-vis S3 bucket (see the README's
// "Data format" section).
export const DATA_BASE_URL = "https://seal-vis.s3.us-east-1.amazonaws.com";

export function getDatasetConfig(datasetId) {
  const baseUrl = `${DATA_BASE_URL}/${datasetId}`;
  const conf = {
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
  if (datasetId === 'WD-76845-097') {
    conf.clusterColumns = ["hdbscan"];
    // conf.csvUrl = "https://seal-vis.s3.us-east-1.amazonaws.com/WD-76845-097/df.csv";
    conf.csvUrl = "https://seal-vis.s3.us-east-1.amazonaws.com/WD-76845-097/small.csv";
    conf.imageUrl = "https://lin-2021-crc-atlas.s3.amazonaws.com/data/WD-76845-097.ome.tif";
    // conf.segmentationUrl = "https://vae-bed.s3.us-east-2.amazonaws.com/good-WD-76845-097.ome.tiff";
    conf.initialChannels = ["Collagen", "Desmin", "CD20"];
  }
  if (datasetId === 'melanoma') {
    conf.csvUrl = "https://seal-vis.s3.us-east-1.amazonaws.com/melanoma/small.csv";

  }
  return conf;
}
