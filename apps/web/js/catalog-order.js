// Keep catalog codes in the same natural order as backend business snapshots.
window.compareCatalogSortText = function compareCatalogSortText(left, right) {
  const parts = value => String(value || "").trim().toLowerCase().match(/[0-9]+|[^0-9]+/g) || [];
  const a = parts(left), b = parts(right);
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const an = /^[0-9]+$/.test(a[i]), bn = /^[0-9]+$/.test(b[i]);
    if (an !== bn) return an ? 1 : -1;
    if (an) {
      const x = a[i].replace(/^0+/, "") || "0", y = b[i].replace(/^0+/, "") || "0";
      if (x.length !== y.length) return x.length - y.length;
      if (x !== y) return x < y ? -1 : 1;
    } else if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  }
  return a.length - b.length;
};
