(() => {
  const canvas = document.getElementById('cityMap3D');
  const context = canvas.getContext('2d', { alpha: false });
  const loading = document.getElementById('mapLoading');
  const compass = document.getElementById('northCompass');
  const mapWidth = 1000;
  const mapHeight = 650;
  const heightScale = 0.085;
  const gridColumns = 124;
  const gridRows = 74;
  const camera = { yaw: 0.34, elevation: 0.94, zoom: 1 };
  let projection;
  let projectedBounds;
  let projectedDistricts = [];
  let neighborPaths = [];
  let cityPaths = [];
  let vertices = [];
  let cells = [];
  let heightPixels;
  let heightWidth;
  let heightHeight;
  let heightRange;
  let geoBounds;
  let mercatorYBounds;
  let selectedId = 'world';
  let hoveredId = null;
  let canvasWidth = 0;
  let canvasHeight = 0;
  let pixelRatio = 1;
  let scale = 1;
  let panX = 0, panY = 0;
  let lastTap = 0;
  let pointerStart = null;
  let didDrag = false;

  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

  // Published site areas are used where available; small point venues use a
  // conservative mapped-footprint estimate. Pixel sizing is logarithmic.
  const markerSpecs = {
    world: { kind: 'world', areaM2: 480000 },
    oct: { kind: 'waterfront', areaM2: 1250000 },
    talent: { kind: 'coastalPark', areaM2: 1287400 },
    civic: { kind: 'civic', areaM2: 136458 },
    pingan: { kind: 'tower', areaM2: 18932 },
    lianhua: { kind: 'hillGarden', areaM2: 1810000 },
    dafen: { kind: 'artVillage', areaM2: 180000 },
    dameisha: { kind: 'beachPark', areaM2: 200700 },
    fortress: { kind: 'fortress', areaM2: 110000 },
    wutong: { kind: 'highMountain', areaM2: 43700000 },
    'futian-reserve': { kind: 'mangrove', areaM2: 3676400 },
    'dapeng-geopark': { kind: 'geopark', areaM2: 46070000 },
    fenghuang: { kind: 'forest', areaM2: 27650000 },
    'oct-wetland': { kind: 'wetland', areaM2: 685000 },
    maluan: { kind: 'waterfallPark', areaM2: 21730000 },
    tanglang: { kind: 'hillPark', areaM2: 9911300 },
    xichong: { kind: 'openBeach', areaM2: 205000 },
    dongchong: { kind: 'cove', areaM2: 180000 },
    xiaomeisha: { kind: 'resort', areaM2: 205300 },
    qiniang: { kind: 'summit', areaM2: 18000000 },
    'biling-falls': { kind: 'waterfall', areaM2: 42000 },
    'xiwan-mangrove': { kind: 'mangroveBay', areaM2: 551000 },
    'fairy-lake': { kind: 'botanical', areaM2: 5457200 },
    'banu-oneavenue': { kind: 'hotpot', areaM2: 1400 },
    'dongmen-food': { kind: 'foodStreet', areaM2: 300000 },
    'yantian-food': { kind: 'seafood', areaM2: 65000 }
  };

  const markerColors = {
    nature: { leaf: '#39775f', leafLight: '#79b878', leafPale: '#d8e69f', deep: '#285f67', water: '#36a9b5', waterLight: '#b5e6db', sand: '#f5d78f', wood: '#8b684d', flower: '#ed8d69', keyline: '#f7edc9' },
    culture: { leaf: '#68aa79', leafLight: '#a1d294', leafPale: '#d6e8a4', deep: '#3f806b', water: '#4bb5b4', waterLight: '#a7e3d5', sand: '#f4d58a', wood: '#a66e4e', flower: '#e98969' },
    city: { leaf: '#65b58d', leafLight: '#a6daa0', leafPale: '#d8eaa7', deep: '#3d8f83', water: '#48afb7', waterLight: '#a9e7dc', sand: '#efd181', wood: '#9a7958', flower: '#ef9b68' },
    food: { leaf: '#68af78', leafLight: '#a8d68e', leafPale: '#d9e99c', deep: '#44856b', water: '#49b5b7', waterLight: '#a7e4d8', sand: '#f5d37b', wood: '#9b7353', flower: '#ea8967' }
  };

  function ringsFromFeature(feature) {
    const geometry = feature.geometry;
    if (geometry.type === 'Polygon') return [geometry.coordinates];
    if (geometry.type === 'MultiPolygon') return geometry.coordinates;
    return [];
  }

  function projectRing(ring) {
    return ring.map(coordinate => projection(coordinate));
  }

  function pointInRing(x, y, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }

  function pointInCity(x, y) {
    for (const district of projectedDistricts) {
      for (const polygon of district.polygons) {
        const [minX, minY, maxX, maxY] = polygon.bounds;
        if (x < minX || x > maxX || y < minY || y > maxY) continue;
        if (!pointInRing(x, y, polygon.rings[0])) continue;
        let inHole = false;
        for (let index = 1; index < polygon.rings.length; index += 1) {
          if (pointInRing(x, y, polygon.rings[index])) { inHole = true; break; }
        }
        if (!inHole) return true;
      }
    }
    return false;
  }

  function sampleHeight(longitude, latitude) {
    const projectedY = Math.log(Math.tan(Math.PI / 4 + (latitude * Math.PI / 180) / 2));
    const u = clamp((longitude - geoBounds[0]) / (geoBounds[2] - geoBounds[0]), 0, 1) * (heightWidth - 1);
    const v = clamp((mercatorYBounds[1] - projectedY) / (mercatorYBounds[1] - mercatorYBounds[0]), 0, 1) * (heightHeight - 1);
    const x0 = Math.floor(u), y0 = Math.floor(v);
    const x1 = Math.min(heightWidth - 1, x0 + 1), y1 = Math.min(heightHeight - 1, y0 + 1);
    const fx = u - x0, fy = v - y0;
    const a = heightPixels[y0 * heightWidth + x0];
    const b = heightPixels[y0 * heightWidth + x1];
    const c = heightPixels[y1 * heightWidth + x0];
    const d = heightPixels[y1 * heightWidth + x1];
    const encoded = (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
    return encoded * heightRange / 255;
  }

  function buildGeometry(geojson) {
    const geoPoints = [];
    function collect(value) {
      if (Array.isArray(value) && typeof value[0] === 'number') geoPoints.push(value);
      else if (Array.isArray(value)) value.forEach(collect);
    }
    geojson.features.forEach(feature => collect(feature.geometry.coordinates));
    geoBounds = [
      Math.min(...geoPoints.map(point => point[0])),
      Math.min(...geoPoints.map(point => point[1])),
      Math.max(...geoPoints.map(point => point[0])),
      Math.max(...geoPoints.map(point => point[1]))
    ];
    const northY = Math.log(Math.tan(Math.PI / 4 + (geoBounds[3] * Math.PI / 180) / 2));
    const southY = Math.log(Math.tan(Math.PI / 4 + (geoBounds[1] * Math.PI / 180) / 2));
    mercatorYBounds = [southY, northY];

    const rawProjection = d3.geoMercator().scale(1).translate([0, 0]);
    const northWest = rawProjection([geoBounds[0], geoBounds[3]]);
    const southEast = rawProjection([geoBounds[2], geoBounds[1]]);
    const rawWidth = southEast[0] - northWest[0];
    const rawHeight = southEast[1] - northWest[1];
    const fitScale = Math.min((mapWidth - 64) / rawWidth, (mapHeight - 56) / rawHeight);
    const offsetX = (mapWidth - rawWidth * fitScale) / 2 - northWest[0] * fitScale;
    const offsetY = (mapHeight - rawHeight * fitScale) / 2 - northWest[1] * fitScale;
    projection = d3.geoMercator().scale(fitScale).translate([offsetX, offsetY]);
    projectedBounds = [
      [northWest[0] * fitScale + offsetX, northWest[1] * fitScale + offsetY],
      [southEast[0] * fitScale + offsetX, southEast[1] * fitScale + offsetY]
    ];
    neighborPaths = [];
    (window.SZ_NEIGHBORS || []).forEach(city => {
      const adjacent = true;
      const rings = [];
      (city.rings || []).forEach(ring => {
        if (!ring || ring.length < 3) return;
        rings.push(ring.map(c => { const p = projection(c); return { x: p[0], y: mapHeight - p[1] }; }));
      });
      if (rings.length) neighborPaths.push({ name: city.name, fill: adjacent ? '#E6D6B0' : '#D4A276', rings: rings });
    });
    projectedDistricts = geojson.features.map(feature => {
      const polygons = ringsFromFeature(feature).map(rings => {
        const projectedRings = rings.map(projectRing);
        const points = projectedRings[0];
        return {
          rings: projectedRings,
          bounds: [Math.min(...points.map(p => p[0])), Math.min(...points.map(p => p[1])), Math.max(...points.map(p => p[0])), Math.max(...points.map(p => p[1]))]
        };
      });
      return { feature, polygons, label: projection(feature.properties.center || d3.geoCentroid(feature)) };
    });
    cityPaths = [];
    projectedDistricts.forEach(d => d.polygons.forEach(poly => poly.rings.forEach(ring => {
      cityPaths.push(ring.map(p => ({ x: p[0], y: mapHeight - p[1] })));
    })));

    const [minX, minY, maxX, maxY] = projectedBounds.flat();
    const stepX = (maxX - minX) / gridColumns;
    const stepY = (maxY - minY) / gridRows;
    vertices = [];
    for (let row = 0; row <= gridRows; row += 1) {
      const vertexRow = [];
      const y = minY + row * stepY;
      for (let column = 0; column <= gridColumns; column += 1) {
        const x = minX + column * stepX;
        const coordinate = projection.invert([x, y]);
        const meters = sampleHeight(coordinate[0], coordinate[1]);
        vertexRow.push({ x, y: mapHeight - y, z: meters * heightScale, meters });
      }
      vertices.push(vertexRow);
    }

    cells = [];
    for (let row = 0; row < gridRows; row += 1) {
      for (let column = 0; column < gridColumns; column += 1) {
        const centerX = minX + (column + 0.5) * stepX;
        const centerY = minY + (row + 0.5) * stepY;
        if (!pointInCity(centerX, centerY)) continue;
        const northWest = vertices[row][column];
        const northEast = vertices[row][column + 1];
        const southWest = vertices[row + 1][column];
        const southEast = vertices[row + 1][column + 1];
        cells.push({ triangles: [[northWest, southWest, northEast], [northEast, southWest, southEast]] });
      }
    }
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    pixelRatio = Math.min(window.devicePixelRatio || 1, 1.5);
    canvasWidth = rect.width;
    canvasHeight = rect.height;
    canvas.width = Math.round(canvasWidth * pixelRatio);
    canvas.height = Math.round(canvasHeight * pixelRatio);
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    render();
  }

  function transform(point) {
    const centerX = (projectedBounds[0][0] + projectedBounds[1][0]) / 2;
    const centerY = (projectedBounds[0][1] + projectedBounds[1][1]) / 2;
    const x = point.x - centerX;
    const y = centerY - point.y;
    const cosYaw = Math.cos(camera.yaw), sinYaw = Math.sin(camera.yaw);
    const rotatedX = x * cosYaw - y * sinYaw;
    const rotatedY = x * sinYaw + y * cosYaw;
    const sinElevation = Math.sin(camera.elevation), cosElevation = Math.cos(camera.elevation);
    const vertical = rotatedY * sinElevation - point.z * cosElevation;
    const depth = rotatedY * cosElevation + point.z * sinElevation;
    const focalLength = Math.max(mapWidth, mapHeight) * 3.2;
    const perspective = focalLength / Math.max(focalLength * 0.55, focalLength - depth);
    return {
      x: canvasWidth / 2 + rotatedX * scale * perspective + panX,
      y: canvasHeight / 2 + vertical * scale * perspective + panY,
      depth
    };
  }

  function setCameraScale() {
    const mapW = projectedBounds[1][0] - projectedBounds[0][0];
    const mapH = projectedBounds[1][1] - projectedBounds[0][1];
    const widthAtYaw = mapW * Math.abs(Math.cos(camera.yaw)) + mapH * Math.abs(Math.sin(camera.yaw));
    const heightAtYaw = (mapW * Math.abs(Math.sin(camera.yaw)) + mapH * Math.abs(Math.cos(camera.yaw))) * Math.sin(camera.elevation) + 160 * Math.cos(camera.elevation);
    const base = Math.min(canvasWidth / widthAtYaw, canvasHeight / heightAtYaw) * 0.95;
    /* cap zoom-in at 1:200000 (1 CSS px = 0.264 mm) */
    if (geoBounds && mapW > 0 && base > 0) {
      const cityMeters = (geoBounds[2] - geoBounds[0]) * 102600;
      const maxMetersPerPx = 200000 * 0.264 / 1000 * 0.94;
      const maxScale = cityMeters / (mapW * maxMetersPerPx);
      if (maxScale > 0) camera.zoom = Math.min(camera.zoom, maxScale / base);
      camera.zoom = Math.max(0.72, camera.zoom);
    }
    scale = base * camera.zoom;
  }

  function colorForHeight(meters, shade) {
    let color;
    if (meters < 60) color = [190, 214, 158];
    else if (meters < 180) color = [145, 190, 125];
    else if (meters < 380) color = [112, 166, 101];
    else if (meters < 650) color = [86, 139, 83];
    else color = [170, 158, 103];
    const factor = clamp(shade, 0.48, 1.16);
    return `rgb(${Math.round(color[0] * factor)},${Math.round(color[1] * factor)},${Math.round(color[2] * factor)})`;
  }

  function shadeTriangle(a, b, c) {
    const ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z;
    const vx = c.x - a.x, vy = c.y - a.y, vz = c.z - a.z;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    if (nz < 0) { nx *= -1; ny *= -1; nz *= -1; }
    const length = Math.hypot(nx, ny, nz) || 1;
    const lightLength = Math.hypot(-0.42, -0.32, 0.85);
    const diffuse = Math.max(0, (nx * -0.42 + ny * -0.32 + nz * 0.85) / (length * lightLength));
    const averageHeight = (a.meters + b.meters + c.meters) / 3;
    return colorForHeight(averageHeight, 0.62 + diffuse * 0.54);
  }

  let oceanCanvas = null, oceanCtx = null;
  function drawOcean() {
    /* water as a faceted triangle mosaic: colour = distance from land */
    const W = 120;
    const H = Math.max(48, Math.round(W * canvasHeight / Math.max(1, canvasWidth)));
    if (!oceanCanvas) oceanCanvas = document.createElement('canvas');
    if (oceanCanvas.width !== W || oceanCanvas.height !== H) {
      oceanCanvas.width = W; oceanCanvas.height = H;
      oceanCtx = oceanCanvas.getContext('2d', { willReadFrequently: true });
    }
    const g = oceanCtx;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = '#04121c';
    g.fillRect(0, 0, W, H);
    const s = W / Math.max(1, canvasWidth);
    g.save(); g.scale(s, s); g.fillStyle = '#ffffff';
    const fillRing = (ring) => {
      g.beginPath();
      ring.forEach((p, i) => { const q = transform({ x: p.x, y: p.y, z: 0 }); i ? g.lineTo(q.x, q.y) : g.moveTo(q.x, q.y); });
      g.closePath(); g.fill();
    };
    neighborPaths.forEach(entry => entry.rings.forEach(fillRing));
    cityPaths.forEach(fillRing);
    g.restore();

    const img = g.getImageData(0, 0, W, H);
    const data = img.data;
    const land = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i += 1) land[i] = data[i * 4] > 140 ? 1 : 0;
    const dist = new Int32Array(W * H).fill(-1);
    const queue = new Int32Array(W * H);
    let head = 0, tail = 0, maxDist = 1;
    for (let i = 0; i < W * H; i += 1) { if (land[i]) { dist[i] = 0; queue[tail++] = i; } }
    while (head < tail) {
      const idx = queue[head++];
      const x = idx % W, y = (idx - x) / W;
      const d = dist[idx] + 1;
      if (x > 0 && dist[idx - 1] === -1) { dist[idx - 1] = d; queue[tail++] = idx - 1; if (d > maxDist) maxDist = d; }
      if (x < W - 1 && dist[idx + 1] === -1) { dist[idx + 1] = d; queue[tail++] = idx + 1; if (d > maxDist) maxDist = d; }
      if (y > 0 && dist[idx - W] === -1) { dist[idx - W] = d; queue[tail++] = idx - W; if (d > maxDist) maxDist = d; }
      if (y < H - 1 && dist[idx + W] === -1) { dist[idx + W] = d; queue[tail++] = idx + W; if (d > maxDist) maxDist = d; }
    }

    const stops = [[197,228,243],[167,216,240],[143,203,232],[111,191,224],[58,169,201]];
    const sampleDist = (sx, sy) => {
      const mx = Math.min(W - 1, Math.max(0, Math.round(sx * W / Math.max(1, canvasWidth))));
      const my = Math.min(H - 1, Math.max(0, Math.round(sy * H / Math.max(1, canvasHeight))));
      const d = dist[my * W + mx];
      return d < 0 ? maxDist : d;
    };
    const bandColor = (d, jitter) => {
      let t = Math.max(0, Math.min(1, d / (maxDist * 0.72)));
      t = Math.pow(t, 0.6);
      const k = Math.min(stops.length - 1, Math.floor(t * stops.length));
      const c = stops[k];
      const f = 0.96 + (jitter || 0) * 0.08;
      return 'rgb(' + Math.round(c[0] * f) + ',' + Math.round(c[1] * f) + ',' + Math.round(c[2] * f) + ')';
    };

    context.fillStyle = '#C5E4F3';
    context.fillRect(0, 0, canvasWidth, canvasHeight);
    const cell = 12;
    const cols = Math.ceil(canvasWidth / cell), rows = Math.ceil(canvasHeight / cell);
    for (let r = 0; r < rows; r += 1) {
      const y0 = r * cell, y1 = Math.min(canvasHeight, y0 + cell);
      for (let c = 0; c < cols; c += 1) {
        const x0 = c * cell, x1 = Math.min(canvasWidth, x0 + cell);
        const d00 = sampleDist(x0, y0), d10 = sampleDist(x1, y0);
        const d01 = sampleDist(x0, y1), d11 = sampleDist(x1, y1);
        const j1 = ((c * 73856093) ^ (r * 19349663)) % 100 / 100;
        context.fillStyle = bandColor((d00 + d10 + d01) / 3, j1);
        context.beginPath();
        context.moveTo(x0, y0); context.lineTo(x1 + 0.5, y0); context.lineTo(x0, y1 + 0.5);
        context.closePath(); context.fill();
        const j2 = ((c * 83492791) ^ (r * 26544357)) % 100 / 100;
        context.fillStyle = bandColor((d10 + d11 + d01) / 3, j2);
        context.beginPath();
        context.moveTo(x1 + 0.5, y0); context.lineTo(x1 + 0.5, y1 + 0.5); context.lineTo(x0, y1 + 0.5);
        context.closePath(); context.fill();
      }
    }

    context.save();
    context.lineWidth = 2;
    context.lineCap = 'round';
    for (let row = 0; row < 10; row += 1) {
      const y = 24 + row * 58;
      context.strokeStyle = row % 4 === 0 ? 'rgba(255,255,255,.20)' : 'rgba(255,255,255,.13)';
      context.beginPath();
      for (let x = -20; x <= canvasWidth + 20; x += 24) {
        const waveY = y + Math.sin(x * 0.018 + row * 0.9) * 4 + Math.sin(x * 0.043 + row) * 1.6;
        if (x === -20) context.moveTo(x, waveY); else context.lineTo(x, waveY);
      }
      context.stroke();
    }
    context.restore();
  }

    function drawNeighbors() {
    if (!neighborPaths.length) return;
    for (const entry of neighborPaths) {
      for (const ring of entry.rings) {
        context.beginPath();
        ring.forEach((p, i) => { const q = transform({ x: p.x, y: p.y, z: 0 }); i ? context.lineTo(q.x, q.y) : context.moveTo(q.x, q.y); });
        context.closePath();
        context.fillStyle = entry.fill;
        context.fill();
        context.strokeStyle = entry.fill === '#E6D6B0' ? 'rgba(178,152,112,.55)' : 'rgba(166,118,76,.6)';
        context.lineWidth = 0.8;
        context.stroke();
      }
    }
  }

  function drawTerrain() {
    const triangles = [];
    for (const cell of cells) {
      for (const triangle of cell.triangles) {
        const points = triangle.map(transform);
        triangles.push({ points, depth: (points[0].depth + points[1].depth + points[2].depth) / 3, fill: shadeTriangle(...triangle) });
      }
    }
    triangles.sort((a, b) => a.depth - b.depth);
    for (const triangle of triangles) {
      const [a, b, c] = triangle.points;
      context.beginPath();
      context.moveTo(a.x, a.y);
      context.lineTo(b.x, b.y);
      context.lineTo(c.x, c.y);
      context.closePath();
      context.fillStyle = triangle.fill;
      context.fill();
    }
  }

  function worldPoint(coordinate, elevationOffset = 0) {
    const projected = projection(coordinate);
    return { x: projected[0], y: mapHeight - projected[1], z: sampleHeight(coordinate[0], coordinate[1]) * heightScale + elevationOffset };
  }

  function strokeRing(ring, stroke, width, elevationOffset = 1.2) {
    context.beginPath();
    ring.forEach((coordinate, index) => {
      const geo = projection.invert(coordinate);
      const meters = sampleHeight(geo[0], geo[1]);
      const projected = transform({ x: coordinate[0], y: mapHeight - coordinate[1], z: meters * heightScale + elevationOffset });
      if (index === 0) context.moveTo(projected.x, projected.y); else context.lineTo(projected.x, projected.y);
    });
    context.closePath();
    context.strokeStyle = stroke;
    context.lineWidth = width;
    context.stroke();
  }

  function drawDistricts() {
    for (const district of projectedDistricts) {
      for (const polygon of district.polygons) {
        for (const ring of polygon.rings) {
          strokeRing(ring, 'rgba(138,144,150,.95)', 1.05, 1.9);
        }
      }
    }
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.font = '800 12px "Microsoft YaHei",system-ui,sans-serif';
    for (const district of projectedDistricts) {
      const properties = district.feature.properties;
      if (!properties.center || !properties.name) continue;
      const position = worldPoint(properties.center, 8);
      const point = transform(position);
      context.lineJoin = 'round';
      context.lineWidth = 4;
      context.strokeStyle = 'rgba(255,253,231,.95)';
      context.strokeText(properties.name, point.x, point.y);
      context.fillStyle = '#20302a';
      context.fillText(properties.name, point.x, point.y);
    }
  }

  function roundedRectPath(x, y, width, height, radius) {
    const r = Math.min(radius, width / 2, height / 2);
    context.beginPath();
    context.moveTo(x + r, y);
    context.lineTo(x + width - r, y);
    context.quadraticCurveTo(x + width, y, x + width, y + r);
    context.lineTo(x + width, y + height - r);
    context.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
    context.lineTo(x + r, y + height);
    context.quadraticCurveTo(x, y + height, x, y + height - r);
    context.lineTo(x, y + r);
    context.quadraticCurveTo(x, y, x + r, y);
    context.closePath();
  }

  function markerSize(place) {
    const area = markerSpecs[place.id]?.areaM2 ?? 100000;
    return clamp(10 + Math.log10(area) * 4.5, 22, 45);
  }

  function markerInk(place) {
    const palette = markerColors[place.category] || markerColors.nature;
    return {
      ...palette,
      outline: '#477c72',
      shadow: 'rgba(45,100,87,.14)',
      white: '#f6f4d9',
      roof: '#e8b975',
      coral: '#e88970'
    };
  }

  function scenePath(points, fill, stroke = null, width = .65) {
    context.beginPath();
    points.forEach(([x, y], index) => index ? context.lineTo(x, y) : context.moveTo(x, y));
    context.closePath();
    context.fillStyle = fill;
    context.fill();
    if (stroke) { context.strokeStyle = stroke; context.lineWidth = width; context.stroke(); }
  }

  function sceneLine(points, color, width = .65) {
    context.beginPath();
    points.forEach(([x, y], index) => index ? context.lineTo(x, y) : context.moveTo(x, y));
    context.strokeStyle = color;
    context.lineWidth = width;
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.stroke();
  }

  function sceneOval(x, y, rx, ry, fill, outline = null, lineWidth = .55) {
    context.beginPath();
    context.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    context.fillStyle = fill;
    context.fill();
    if (outline) { context.strokeStyle = outline; context.lineWidth = lineWidth; context.stroke(); }
  }

  function sceneTree(x, y, size, colors, style = 'round') {
    const trunk = size * .16;
    scenePath([[x - trunk / 2, y], [x - trunk / 2, y - size * .43], [x + trunk / 2, y - size * .43], [x + trunk / 2, y]], colors.wood);
    if (style === 'pine') {
      scenePath([[x, y - size], [x - size * .38, y - size * .45], [x - size * .2, y - size * .48], [x - size * .47, y - size * .22], [x + size * .47, y - size * .22], [x + size * .2, y - size * .48], [x + size * .38, y - size * .45]], colors.deep, colors.keyline, .55);
      scenePath([[x, y - size * .88], [x - size * .27, y - size * .49], [x, y - size * .55], [x + size * .14, y - size * .28], [x + size * .33, y - size * .28]], colors.leaf);
      return;
    }
    sceneOval(x, y - size * .69, size * .42, size * .36, colors.leaf, colors.keyline);
    sceneOval(x - size * .19, y - size * .56, size * .25, size * .23, colors.leafLight, colors.keyline);
    sceneOval(x + size * .17, y - size * .75, size * .22, size * .2, colors.leafPale, colors.keyline);
  }

  function sceneWater(y, colors, width = 34) {
    scenePath([[-width, y + 4], [-width * .58, y], [-width * .14, y + 3], [width * .3, y - 1], [width, y + 4], [width, y + 12], [-width, y + 12]], colors.waterLight);
    sceneLine([[-width * .72, y + 4], [-width * .4, y + 3], [-width * .13, y + 4]], colors.white, .5);
    sceneLine([[width * .18, y + 6], [width * .52, y + 5], [width * .76, y + 6]], colors.water, .7);
  }

  function sceneMountain(x, y, width, height, colors, snow = false) {
    scenePath([[x - width / 2, y], [x - width * .18, y - height * .76], [x, y - height], [x + width * .16, y - height * .69], [x + width / 2, y]], colors.deep);
    scenePath([[x - width * .18, y - height * .76], [x, y - height], [x + width * .16, y - height * .69], [x + width * .06, y - height * .75], [x - width * .02, y - height * .66]], colors.leafLight);
    scenePath([[x - width / 2, y], [x - width * .18, y - height * .76], [x - width * .08, y - height * .59], [x - width * .22, y]], colors.leaf);
    if (snow) scenePath([[x - width * .18, y - height * .76], [x, y - height], [x + width * .16, y - height * .69], [x + width * .04, y - height * .77], [x - width * .03, y - height * .69]], colors.white);
    sceneLine([[x - width * .18, y - height * .76], [x, y - height], [x + width * .16, y - height * .69]], colors.keyline || colors.leafPale, .8);
  }

  function sceneBuilding(x, ground, width, height, colors, style = 'glass') {
    const side = width * .2;
    scenePath([[x - width / 2, ground - height], [x + width / 2, ground - height + 2], [x + width / 2, ground], [x - width / 2, ground - 1]], colors.leafPale);
    scenePath([[x + width / 2, ground - height + 2], [x + width / 2 + side, ground - height - 2], [x + width / 2 + side, ground - 2], [x + width / 2, ground]], colors.deep);
    scenePath([[x - width / 2 - 1, ground - height], [x, ground - height - 4], [x + width / 2 + side, ground - height - 2], [x + width / 2, ground - height + 2]], style === 'historic' ? colors.roof : colors.waterLight);
    if (style === 'glass') {
      for (let row = 1; row < 5; row += 1) {
        const yy = ground - height + row * height / 5;
        sceneLine([[x - width * .38, yy], [x + width * .35, yy + 1]], colors.white, .55);
      }
      sceneLine([[x - width * .05, ground - height + 4], [x - width * .05, ground - 2]], colors.water, .55);
    } else {
      sceneLine([[x - width * .37, ground - height * .36], [x + width * .34, ground - height * .36]], colors.wood, .7);
      sceneLine([[x - width * .32, ground - height * .68], [x + width * .31, ground - height * .68]], colors.wood, .7);
      scenePath([[x - width * .1, ground], [x - width * .1, ground - height * .27], [x + width * .11, ground - height * .27], [x + width * .11, ground]], colors.deep);
    }
  }

  function drawMiniScene(kind, colors) {
    // A floating, low-profile diorama: faceted terrain and tiny architectural details.
    sceneOval(1.5, -1.8, 19, 3.3, colors.shadow);
    scenePath([[-19, -4], [-9, -9], [4, -7], [18, -3], [10, 1], [-7, 2]], colors.leafPale);
    scenePath([[-19, -4], [-7, -1], [8, -3], [18, -3], [10, 1], [-7, 2]], colors.leafLight);

    switch (kind) {
      case 'world':
        scenePath([[-13, -5], [-12, -18], [-3, -25], [5, -19], [6, -5]], colors.sand);
        scenePath([[-12, -18], [-3, -25], [-1, -20], [-8, -15], [-7, -5]], colors.flower);
        sceneBuilding(12, -5, 8, 25, colors, 'glass');
        sceneOval(-3, -7, 2.2, 2.2, colors.coral);
        sceneTree(-17, -4, 8, colors, 'pine');
        sceneLine([[-10, -5], [-4, -9], [4, -8], [9, -5]], colors.white, .7);
        break;
      case 'waterfront':
        sceneWater(-9, colors, 20);
        sceneBuilding(-5, -7, 13, 13, colors);
        sceneBuilding(7, -8, 11, 17, colors);
        sceneTree(16, -5, 10, colors);
        sceneLine([[-16, -5], [-9, -8], [0, -7], [8, -4]], colors.sand, 1.2);
        break;
      case 'coastalPark':
        sceneWater(-12, colors, 20);
        scenePath([[-18, -6], [-7, -12], [5, -10], [16, -6]], colors.sand);
        sceneTree(-12, -5, 13, colors, 'pine'); sceneTree(-3, -7, 10, colors);
        sceneTree(10, -5, 13, colors, 'pine');
        sceneLine([[-9, -9], [2, -11], [13, -7]], colors.white, .8);
        break;
      case 'civic':
        scenePath([[-17, -7], [-14, -12], [-8, -15], [0, -17], [9, -14], [16, -9], [18, -6]], colors.leaf);
        scenePath([[-15, -9], [-8, -16], [0, -20], [9, -16], [16, -10], [11, -8], [0, -12], [-10, -7]], colors.waterLight);
        scenePath([[-13, -8], [-8, -12], [0, -15], [9, -12], [14, -8], [7, -6], [0, -9], [-8, -5]], colors.leafPale);
        sceneBuilding(-1, -5, 17, 8, colors, 'glass');
        sceneLine([[-13, -6], [0, -10], [12, -6]], colors.white, .7);
        break;
      case 'tower':
        scenePath([[-7, -4], [-4, -34], [0, -39], [5, -32], [8, -4]], colors.deep);
        scenePath([[-5, -7], [-3, -31], [0, -36], [1, -7]], colors.waterLight);
        scenePath([[1, -7], [1, -36], [5, -31], [7, -6]], colors.leafLight);
        for (let yy = -11; yy > -31; yy -= 4) sceneLine([[-4, yy], [5, yy + 1]], colors.white, .45);
        scenePath([[-4, -33], [0, -40], [4, -33]], colors.leafPale);
        sceneTree(-11, -4, 9, colors); sceneTree(13, -4, 11, colors, 'pine');
        break;
      case 'hillGarden':
        scenePath([[-18, -4], [-11, -18], [-3, -11], [3, -22], [12, -9], [18, -4]], colors.leaf);
        scenePath([[-11, -18], [-3, -11], [3, -22], [7, -10], [1, -7], [-7, -11]], colors.leafLight);
        sceneTree(-12, -6, 12, colors, 'pine'); sceneTree(13, -5, 10, colors);
        scenePath([[-9, -5], [-4, -10], [1, -11], [7, -6]], colors.sand);
        sceneOval(2, -15, 1.4, 1.4, colors.flower); sceneOval(-1, -13, 1.1, 1.1, colors.white);
        break;
      case 'artVillage':
        sceneBuilding(-9, -5, 11, 13, colors, 'historic');
        sceneBuilding(2, -5, 12, 17, colors, 'historic');
        scenePath([[8, -5], [8, -17], [15, -19], [15, -5]], colors.flower);
        scenePath([[-15, -8], [-11, -12], [-7, -8]], colors.water);
        sceneLine([[10, -10], [13, -11]], colors.white, .7);
        sceneLine([[-3, -6], [5, -9], [11, -7]], colors.sand, 1);
        break;
      case 'beachPark': case 'openBeach': case 'resort': case 'cove':
        sceneWater(-9, colors, 21);
        scenePath([[-20, -5], [-10, -12], [0, -9], [9, -12], [19, -5], [10, 0], [-9, 1]], colors.sand);
        sceneLine([[-15, -8], [-6, -10], [1, -8]], colors.white, .9);
        if (kind === 'resort') {
          sceneBuilding(-8, -8, 13, 16, colors);
          scenePath([[6, -7], [6, -14], [13, -19], [20, -14], [20, -7]], colors.flower);
          sceneLine([[13, -17], [13, -8]], colors.white, .6);
        } else {
          sceneTree(14, -5, 14, colors, 'pine');
          scenePath([[-8, -7], [-4, -16], [0, -7]], colors.flower);
          sceneLine([[-4, -16], [-4, -6]], colors.wood, .75);
          sceneOval(-12, -7, 1.2, 1.2, colors.white);
        }
        break;
      case 'fortress':
        scenePath([[-16, -6], [-15, -19], [-10, -19], [-10, -23], [-5, -20], [-5, -17], [5, -17], [5, -21], [11, -18], [11, -15], [16, -15], [16, -5]], colors.roof);
        scenePath([[-14, -7], [-13, -17], [-7, -17], [-7, -13], [7, -13], [7, -16], [14, -14], [14, -5]], colors.sand);
        sceneLine([[-15, -19], [-10, -22], [-5, -19], [0, -22], [6, -19], [11, -21], [16, -17]], colors.coral, 1.4);
        scenePath([[-3, -5], [-3, -13], [3, -13], [3, -5]], colors.deep);
        sceneLine([[-11, -12], [-8, -12]], colors.water, .8); sceneLine([[8, -11], [11, -11]], colors.water, .8);
        break;
      case 'highMountain': case 'geopark': case 'forest': case 'summit': case 'hillPark': case 'waterfallPark': case 'waterfall':
        if (kind === 'geopark') sceneWater(-5, colors, 20);
        if (kind === 'waterfall' || kind === 'waterfallPark') {
          sceneMountain(-8, -5, 22, 22, colors); sceneMountain(8, -5, 20, 18, colors);
          scenePath([[-1, -11], [1, -11], [2, -3], [-1, -2]], colors.waterLight);
          sceneOval(1, -2, 5, 1.8, colors.water);
          sceneLine([[0, -8], [1, -4], [0, -2]], colors.white, .65);
        } else if (kind === 'geopark') {
          scenePath([[-19, -5], [-14, -17], [-8, -11], [-3, -21], [3, -10], [9, -18], [18, -5]], colors.roof);
          scenePath([[-17, -6], [-13, -15], [-9, -10], [-4, -18], [2, -8], [9, -15], [16, -6]], colors.flower);
          sceneLine([[-15, -7], [-11, -10], [-7, -7], [-3, -13], [2, -7], [8, -10], [14, -6]], colors.sand, 1.1);
        } else {
          const peaks = kind === 'highMountain' ? [[-10, 21], [2, 31], [13, 18]] : kind === 'summit' ? [[-12, 17], [0, 29], [13, 18]] : [[-11, 16], [2, 23], [13, 15]];
          peaks.forEach(([x, h], index) => sceneMountain(x, -5, index === 1 ? 22 : 19, h, colors, kind === 'highMountain' || kind === 'summit'));
          sceneTree(-16, -5, 10, colors, 'pine'); sceneTree(17, -4, 11, colors, 'pine');
          if (kind === 'hillPark' || kind === 'waterfallPark') sceneLine([[-10, -6], [-4, -11], [2, -12], [8, -7]], colors.sand, 1.2);
        }
        if (kind === 'forest') { sceneTree(-5, -5, 12, colors, 'pine'); sceneTree(8, -5, 13, colors, 'pine'); }
        break;
      case 'mangrove': case 'mangroveBay': case 'wetland':
        sceneWater(-9, colors, 20);
        sceneTree(-13, -5, 15, colors); sceneTree(-3, -7, 13, colors); sceneTree(11, -5, 17, colors);
        sceneLine([[-14, -6], [-13, -2], [-16, 0]], colors.wood, .65);
        sceneLine([[-10, -6], [-8, -1], [-7, 0]], colors.wood, .65);
        sceneLine([[10, -5], [8, -1], [6, 0]], colors.wood, .65);
        if (kind === 'wetland') { sceneOval(3, -12, 4, 2.3, colors.water); sceneLine([[2, -12], [1, -17]], colors.deep, .7); sceneLine([[4, -12], [6, -16]], colors.leaf, .7); }
        else { scenePath([[0, -19], [3, -21], [6, -20], [4, -19], [2, -20], [1, -18]], colors.white); }
        break;
      case 'botanical':
        scenePath([[-14, -5], [-12, -18], [0, -27], [12, -18], [14, -5]], colors.waterLight);
        scenePath([[-11, -6], [-10, -17], [0, -24], [10, -17], [11, -6]], colors.leafPale);
        sceneLine([[-14, -17], [0, -27], [14, -17]], colors.deep, .8);
        sceneLine([[0, -26], [0, -5]], colors.white, .65);
        sceneTree(-6, -5, 13, colors); sceneTree(7, -5, 14, colors, 'pine');
        sceneOval(0, -13, 1.5, 2, colors.flower);
        break;
      case 'hotpot':
        sceneBuilding(0, -4, 27, 17, colors, 'historic');
        scenePath([[-13, -19], [13, -19], [10, -14], [-10, -14]], colors.coral);
        sceneLine([[-7, -22], [-6, -25]], colors.white, .75); sceneLine([[0, -22], [1, -26]], colors.white, .75); sceneLine([[6, -22], [7, -24]], colors.white, .75);
        sceneOval(0, -10, 5.2, 2.4, colors.water); sceneLine([[-3, -10], [0, -7], [3, -10]], colors.sand, 1);
        break;
      case 'foodStreet':
        sceneBuilding(-11, -5, 10, 15, colors, 'historic'); sceneBuilding(0, -5, 10, 20, colors);
        sceneBuilding(11, -5, 10, 13, colors, 'historic');
        scenePath([[-17, -17], [-7, -17], [-9, -13], [-16, -13]], colors.coral);
        scenePath([[-5, -22], [5, -22], [3, -18], [-4, -18]], colors.sand);
        scenePath([[6, -15], [16, -15], [14, -11], [7, -11]], colors.flower);
        sceneLine([[-15, -8], [15, -8]], colors.water, .8);
        break;
      case 'seafood':
        sceneBuilding(-5, -5, 22, 16, colors, 'historic');
        scenePath([[-16, -19], [6, -19], [2, -14], [-13, -14]], colors.water);
        sceneOval(11, -10, 6, 3.5, colors.coral);
        scenePath([[15, -10], [20, -14], [20, -6]], colors.flower);
        sceneOval(9, -11, .65, .65, colors.deep);
        sceneLine([[-1, -9], [4, -9]], colors.white, .7);
        break;
      default:
        sceneTree(0, -4, 20, colors, 'pine');
    }
  }

  function drawFlatMarker(place, point) {
    const active = place.id === selectedId || place.id === hoveredId;
    const size = markerSize(place);
    const top = point.y - size * .98;
    const labelY = point.y + 5;
    const markerPalette = markerInk(place);
    context.save();
    context.translate(point.x, point.y);
    context.scale(size / 42, size / 42);
    drawMiniScene(markerSpecs[place.id]?.kind || 'forest', markerPalette);
    context.restore();

    let labelBounds = null;
    if (active) {
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.font = '800 10px "Microsoft YaHei",system-ui,sans-serif';
      const labelWidth = context.measureText(place.name).width + 14;
      const labelHeight = 19;
      const labelX = point.x - labelWidth / 2;
      labelBounds = { left: labelX - 3, right: labelX + labelWidth + 3, top: labelY - 3, bottom: labelY + labelHeight + 3 };
      roundedRectPath(labelX, labelY, labelWidth, labelHeight, 8);
      context.fillStyle = '#f5f1d9';
      context.fill();
      context.strokeStyle = 'rgba(69,126,113,.72)';
      context.lineWidth = .8;
      context.stroke();
      context.fillStyle = '#365f58';
      context.fillText(place.name, point.x, labelY + labelHeight / 2 + .5);
    }
    return {
      left: Math.min(point.x - size * .56, labelBounds?.left ?? Infinity),
      right: Math.max(point.x + size * .56, labelBounds?.right ?? -Infinity),
      top: top - 2,
      bottom: Math.max(point.y + 6, labelBounds?.bottom ?? -Infinity),
      centerX: point.x,
      centerY: point.y - size * .44,
      hitRadius: Math.max(18, size * .52)
    };
  }

  function drawLandmarks() {
    const anchors = new Map();
    const places = [];
    for (const place of (window.cityQuest && window.cityQuest.getVisiblePlaces ? window.cityQuest.getVisiblePlaces() : [])) {
      const ground = worldPoint([place.lon, place.lat], 1.8);
      const anchor = transform(ground);
      places.push({ place, anchor });
    }
    places.sort((a, b) => a.anchor.depth - b.anchor.depth);
    for (const { place, anchor } of places) anchors.set(place.id, drawFlatMarker(place, anchor));
    return anchors;
  }

  const NEIGHBOR_LABELS = [
    { name: '东莞', lon: 113.95, lat: 22.86 },
    { name: '惠州', lon: 114.46, lat: 22.71 },
    { name: '香港', lon: 114.10, lat: 22.40 }
  ];
  function drawNeighborLabels() {
    if (!projection) return;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.font = '800 12px "Microsoft YaHei",system-ui,sans-serif';
    for (const label of NEIGHBOR_LABELS) {
      const projected = projection([label.lon, label.lat]);
      const point = transform({ x: projected[0], y: mapHeight - projected[1], z: 0 });
      if (point.x < -60 || point.x > canvasWidth + 60 || point.y < -60 || point.y > canvasHeight + 60) continue;
      context.lineJoin = 'round';
      context.lineWidth = 4;
      context.strokeStyle = 'rgba(255,255,255,.85)';
      context.strokeText(label.name, point.x, point.y);
      context.fillStyle = '#3b3226';
      context.fillText(label.name, point.x, point.y);
    }
  }

  let landmarkAnchors = new Map();
  function render() {
    if (!projection || !canvasWidth || !canvasHeight) return;
    setCameraScale();
    drawOcean();
    drawNeighbors();
    drawTerrain();
    drawDistricts();
    drawNeighborLabels();
    landmarkAnchors = drawLandmarks();
    if (compass) compass.style.transform = `rotate(${-camera.yaw * 180 / Math.PI}deg)`;
    if (window.cityTerrainHook) window.cityTerrainHook();
  }

  function nearestLandmark(x, y) {
    let nearest = null, distance = Infinity;
    for (const [id, marker] of landmarkAnchors) {
      const nextDistance = Math.hypot(marker.centerX - x, marker.centerY - y);
      const insideBounds = x >= marker.left && x <= marker.right && y >= marker.top && y <= marker.bottom;
      if ((insideBounds || nextDistance < marker.hitRadius) && nextDistance < distance) { nearest = id; distance = nextDistance; }
    }
    return nearest;
  }

  function setZoom(value) {
    camera.zoom = clamp(value, 0.72, 24);
    window.dispatchEvent(new CustomEvent('city-map-zoom', { detail: camera.zoom }));
    render();
  }

  function reset() {
    panX = 0; panY = 0;
    camera.yaw = window.matchMedia('(max-width: 700px)').matches ? 0.58 : 0.34;
    camera.elevation = 0.94;
    camera.zoom = 1;
    window.dispatchEvent(new CustomEvent('city-map-zoom', { detail: camera.zoom }));
    render();
  }

  const touchPoints = new Map();
  let pinchStart = null;
  canvas.addEventListener('pointerdown', event => {
    touchPoints.set(event.pointerId, { x: event.clientX, y: event.clientY });
    try{canvas.setPointerCapture(event.pointerId);}catch(_e){}
    if (touchPoints.size >= 2) {
      const pts = [...touchPoints.values()];
      pinchStart = { dist: Math.max(1, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)), zoom: camera.zoom };
      pointerStart = null;
      didDrag = true;
      return;
    }
    pointerStart = { x: event.clientX, y: event.clientY, yaw: camera.yaw, elevation: camera.elevation, panX: panX, panY: panY, id: event.pointerId };
    didDrag = false;
  });
  canvas.addEventListener('pointermove', event => {
    if (touchPoints.has(event.pointerId)) touchPoints.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pinchStart && touchPoints.size >= 2) {
      const pts = [...touchPoints.values()];
      const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      setZoom(pinchStart.zoom * (d / pinchStart.dist));
      return;
    }
    if (pointerStart && pointerStart.id === event.pointerId) {
      const dx = event.clientX - pointerStart.x, dy = event.clientY - pointerStart.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) didDrag = true;
      if (didDrag) {
        if (event.shiftKey) {
          camera.yaw = pointerStart.yaw + dx * 0.006;
          camera.elevation = clamp(pointerStart.elevation - dy * 0.004, 0.38, 1.42);
        } else {
          panX = pointerStart.panX + dx;
          panY = pointerStart.panY + dy;
          const lim = Math.max(canvasWidth, canvasHeight) * 1.1;
          panX = clamp(panX, -lim, lim); panY = clamp(panY, -lim, lim);
        }
        render();
      }
    } else {
      const rect = canvas.getBoundingClientRect();
      const nextHover = nearestLandmark(event.clientX - rect.left, event.clientY - rect.top);
      if (nextHover !== hoveredId) { hoveredId = nextHover; canvas.style.cursor = hoveredId ? 'pointer' : 'grab'; render(); }
    }
  });
  canvas.addEventListener('pointerup', event => {
    touchPoints.delete(event.pointerId);
    if (touchPoints.size < 2) pinchStart = null;
    if (!pointerStart || pointerStart.id !== event.pointerId) return;
    const rect = canvas.getBoundingClientRect();
    if (!didDrag) {
      const touched = nearestLandmark(event.clientX - rect.left, event.clientY - rect.top);
      if (touched && window.cityQuest && window.cityQuest.select) window.cityQuest.select(touched);
      if (event.pointerType === 'touch') {
        const now = performance.now();
        if (now - lastTap < 350) setZoom(camera.zoom * 1.25);
        lastTap = now;
      }
    }
    pointerStart = null;
  });
  canvas.addEventListener('pointercancel', event => { touchPoints.delete(event.pointerId); if (touchPoints.size < 2) pinchStart = null; pointerStart = null; });
  canvas.addEventListener('wheel', event => {
    event.preventDefault();
    setZoom(camera.zoom * (event.deltaY < 0 ? 1.1 : 0.91));
  }, { passive: false });
  canvas.addEventListener('keydown', event => {
    if (event.key === '+' || event.key === '=') setZoom(camera.zoom * 1.18);
    else if (event.key === '-' || event.key === '_') setZoom(camera.zoom / 1.18);
    else if (event.key.startsWith('Arrow')) {
      if (event.key === 'ArrowLeft') camera.yaw -= 0.08;
      if (event.key === 'ArrowRight') camera.yaw += 0.08;
      if (event.key === 'ArrowUp') camera.elevation = clamp(camera.elevation + 0.06, 0.38, 1.42);
      if (event.key === 'ArrowDown') camera.elevation = clamp(camera.elevation - 0.06, 0.38, 1.42);
      render();
    }
  });
  function panTo(lon, lat) {
    const p = window.cityMap3D.project(lon, lat);
    if (!p) return;
    panX += canvasWidth / 2 - p.x;
    panY += canvasHeight / 2 - p.y;
    const lim = Math.max(canvasWidth, canvasHeight) * 1.1;
    panX = clamp(panX, -lim, lim); panY = clamp(panY, -lim, lim);
    render();
  }
  window.cityMap3D = { panTo, setSelected(id) { selectedId = id; render(); }, setZoom, reset, getZoom(){return camera.zoom;}, zoomBy(f){ setZoom(camera.zoom*f); }, project(lon,lat){ if(!projection) return null; const p=transform(worldPoint([lon,lat],2)); return {x:p.x,y:p.y,depth:p.depth}; }, render };
  new ResizeObserver(resize).observe(canvas);

  async function start() {
    let geojson, meta;
    if (window.SHENZHEN_CITY_MAP_DATA) {
      geojson = window.SHENZHEN_CITY_MAP_DATA.districts;
      meta = window.SHENZHEN_CITY_MAP_DATA.terrainMeta;
    } else {
      const [districtsResponse, metaResponse] = await Promise.all([
        fetch('./data/shenzhen-districts.geojson'),
        fetch('./data/terrain-meta.json')
      ]);
      if (!districtsResponse.ok || !metaResponse.ok) throw new Error('���������޷�����');
      [geojson, meta] = await Promise.all([districtsResponse.json(), metaResponse.json()]);
    }
    if (window.SHENZHEN_CITY_MAP_DATA?.terrainValues) {
      const encodedHeights = atob(window.SHENZHEN_CITY_MAP_DATA.terrainValues);
      heightPixels = Uint8Array.from(encodedHeights, value => value.charCodeAt(0));
      heightWidth = meta.terrainWidth;
      heightHeight = meta.terrainHeight;
    } else {
      const image = new Image();
      image.src = window.SHENZHEN_CITY_MAP_DATA?.terrainImage || './data/terrain-height.png';
      await image.decode();
      const buffer = document.createElement('canvas');
      buffer.width = image.naturalWidth;
      buffer.height = image.naturalHeight;
      const bufferContext = buffer.getContext('2d', { willReadFrequently: true });
      bufferContext.drawImage(image, 0, 0);
      const imageData = bufferContext.getImageData(0, 0, buffer.width, buffer.height);
      heightPixels = new Uint8Array(buffer.width * buffer.height);
      for (let index = 0; index < heightPixels.length; index += 1) heightPixels[index] = imageData.data[index * 4];
      heightWidth = buffer.width;
      heightHeight = buffer.height;
    }
    heightRange = meta.heightRangeMeters;
    buildGeometry(geojson);
    selectedId = (window.cityQuest && window.cityQuest.getSelected) ? window.cityQuest.getSelected() : null;
    loading.hidden = true;
    resize();
  }

  start().catch(error => {
    loading.textContent = `��ͼ����ʧ�ܣ�${error.message}`;
    loading.hidden = false;
  });
})();
