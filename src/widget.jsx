import React, { useEffect, useMemo } from "react";
import Seal from "./Seal.jsx";
import { createRender, useModelState } from "@anywidget/react";
import "./index.css";

// DataFrames passed to the Python widget arrive as file bytes (DataViews): the
// cells as CSV for the views and as Parquet for the analysis, the SHAP values as
// Parquet. They take the place of the config's csvUrl, parquetUrl and shapUrl.
function toArrayBuffer(view) {
	return view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength);
}

const render = createRender(() => {
	const [value, setValue] = useModelState("value");
	const [config] = useModelState("config");
	const [cellsCsv] = useModelState("cells_csv");
	const [cellsParquet] = useModelState("cells_parquet");
	const [shapParquet] = useModelState("shap_parquet");

	const csvUrl = useMemo(
		() => (cellsCsv ? URL.createObjectURL(new Blob([cellsCsv], { type: "text/csv" })) : null),
		[cellsCsv],
	);
	useEffect(() => () => csvUrl && URL.revokeObjectURL(csvUrl), [csvUrl]);

	const dataset = useMemo(
		() => ({
			...config,
			...(csvUrl && { csvUrl }),
			...(cellsParquet && { parquetData: toArrayBuffer(cellsParquet) }),
			...(shapParquet && { shapData: toArrayBuffer(shapParquet) }),
		}),
		[config, csvUrl, cellsParquet, shapParquet],
	);

	return (
		<div id="widget">
			<Seal value={value} setValue={setValue} config={dataset} isWidget={true} height={600} />
		</div>
	);
});

export default { render };
