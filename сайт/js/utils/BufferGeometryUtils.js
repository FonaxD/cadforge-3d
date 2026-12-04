import * as THREE from 'three';

export function toTrianglesDrawMode(geometry, drawMode) {
  if (geometry.index === null) return geometry;

  const triangles = geometry.toNonIndexed();
  if (drawMode === THREE.TriangleFanDrawMode) {
    const index = [];
    const vertexCount = triangles.attributes.position.count;
    for (let i = 0; i < vertexCount; i += 3) {
      if (i > 0) index.push(0, i + 1, i + 2);
    }
    if (index.length > 0) triangles.setIndex(index);
  }
  return triangles;
}
