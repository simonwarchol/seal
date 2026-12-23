// Numeric helpers matching what the Python server computed with pandas/numpy.

// Mean that skips NaN, like pandas. `rows` limits it to those row numbers.
export function nanMean(values, rows) {
  const n = rows ? rows.length : values.length;
  let sum = 0;
  let count = 0;
  for (let k = 0; k < n; k++) {
    const value = values[rows ? rows[k] : k];
    if (!Number.isNaN(value)) {
      sum += value;
      count += 1;
    }
  }
  return count > 0 ? sum / count : NaN;
}

// [min, max] skipping NaN, like pandas.
export function nanExtent(values) {
  let min = Infinity;
  let max = -Infinity;
  for (const value of values) {
    if (Number.isNaN(value)) continue;
    if (value < min) min = value;
    if (value > max) max = value;
  }
  return min <= max ? [min, max] : [NaN, NaN];
}

// What the server returned when a feature has no spread to plot.
export function emptyHistogram(binCount = 20) {
  return {
    counts: new Array(binCount).fill(0),
    bins: Array.from({ length: binCount + 1 }, (_, i) => i),
    min: 0,
    max: 0,
  };
}

// numpy.histogram(values, bins=binCount, range=(min, max), density=True) over
// the finite values in `rows`, with numpy's bin edges and edge rules.
export function histogram(values, rows, binCount = 20) {
  const finite = [];
  let min = Infinity;
  let max = -Infinity;
  for (const row of rows) {
    const value = values[row];
    if (!Number.isFinite(value)) continue;
    finite.push(value);
    if (value < min) min = value;
    if (value > max) max = value;
  }
  if (finite.length === 0 || min === max) return emptyHistogram(binCount);

  const step = (max - min) / binCount;
  const bins = Array.from({ length: binCount + 1 }, (_, i) => i * step + min);
  bins[binCount] = max;

  const norm = binCount / (max - min);
  const tally = new Array(binCount).fill(0);
  for (const value of finite) {
    let bin = Math.trunc((value - min) * norm);
    if (bin === binCount) bin -= 1;
    // Rounding can land a value one bin off; the last bin includes its right edge.
    if (value < bins[bin]) bin -= 1;
    else if (value >= bins[bin + 1] && bin !== binCount - 1) bin += 1;
    tally[bin] += 1;
  }
  const counts = tally.map((count, i) => {
    const density = count / (bins[i + 1] - bins[i]) / finite.length;
    return Number.isFinite(density) ? density : 0;
  });
  return { counts, bins, min, max };
}

// `k` distinct indices below `n`, in random order. Seeded, so the same
// selection always yields the same sample and plots don't reshuffle on re-render.
export function sampleIndices(n, k, seed = 0) {
  const random = mulberry32(seed);
  const pool = Array.from({ length: n }, (_, i) => i);
  const count = Math.min(k, n);
  for (let i = 0; i < count; i++) {
    const j = i + Math.floor(random() * (n - i));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, count);
}

function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
