const WINDOW_SIZE = 12;

export type MarkerWindow = { before: string; after: string };

export function markerFor(field: string): string {
  return `ZQX_${field}_ZQX`;
}

export function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, " ");
}

/** Replaces every field's marker with that field's value. */
export function fillMarkers(text: string, values: Record<string, string>): string {
  return Object.entries(values).reduce(
    (filled, [field, value]) => filled.replaceAll(markerFor(field), () => value),
    text,
  );
}

/** The text around each occurrence of a field's marker, with other markers filled in. */
export function markerWindows(
  text: string,
  field: string,
  values: Record<string, string>,
): MarkerWindow[] {
  const marker = markerFor(field);
  const windows: MarkerWindow[] = [];
  for (let at = text.indexOf(marker); at !== -1; at = text.indexOf(marker, at + marker.length)) {
    const before = collapseWhitespace(fillMarkers(text.slice(0, at), values)).trimStart();
    const after = collapseWhitespace(fillMarkers(text.slice(at + marker.length), values)).trimEnd();
    windows.push({ before: before.slice(-WINDOW_SIZE), after: after.slice(0, WINDOW_SIZE) });
  }
  return windows;
}
