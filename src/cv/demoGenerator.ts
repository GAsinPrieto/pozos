/**
 * Generates a realistic pair of synthetic aerial/field photos for instant testing:
 * - Photo 1 (Base): Wide orthophoto-style terrain with farm roads, stone walls, buildings,
 *   trees, dry creek, and 3 well structures.
 * - Photo 2 (Overlay): Cropped, rotated (-31 deg), scaled (0.86x), shifted, and color-graded
 *   differently (warmer dry-season tone + slight lighting shift) so the user can test
 *   automatic identification, rotation, scaling, and well marking with one click.
 */
export async function generateDemoPhotoFiles(): Promise<File[]> {
  const baseCanvas = document.createElement('canvas');
  baseCanvas.width = 1100;
  baseCanvas.height = 780;
  const ctx = baseCanvas.getContext('2d');
  if (!ctx) throw new Error('No se pudo inicializar Canvas 2D');

  // Seeded PRNG for reproducible textured landscape
  let seed = 918273;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  // Base terrain patches
  ctx.fillStyle = '#4e5d3e';
  ctx.fillRect(0, 0, baseCanvas.width, baseCanvas.height);

  // Agricultural parcel polygons
  const parcels = [
    { pts: [[0, 0], [430, 0], [390, 340], [0, 310]], color: '#5c6b43' },
    { pts: [[430, 0], [1100, 0], [1100, 290], [670, 360], [390, 340]], color: '#6b6747' },
    { pts: [[0, 310], [390, 340], [470, 780], [0, 780]], color: '#4c593c' },
    { pts: [[390, 340], [670, 360], [820, 780], [470, 780]], color: '#706849' },
    { pts: [[670, 360], [1100, 290], [1100, 780], [820, 780]], color: '#556445' },
  ];

  for (const p of parcels) {
    ctx.beginPath();
    ctx.moveTo(p.pts[0][0], p.pts[0][1]);
    for (let i = 1; i < p.pts.length; i++) ctx.lineTo(p.pts[i][0], p.pts[i][1]);
    ctx.closePath();
    ctx.fillStyle = p.color;
    ctx.fill();
    ctx.strokeStyle = '#36402b';
    ctx.lineWidth = 3;
    ctx.stroke();
  }

  // Plowed crop lines for rich local gradients
  ctx.save();
  ctx.strokeStyle = 'rgba(30, 36, 20, 0.22)';
  ctx.lineWidth = 2;
  for (let y = 16; y < 310; y += 12) {
    ctx.beginPath();
    ctx.moveTo(15, y);
    ctx.lineTo(395 - y * 0.1, y + 18);
    ctx.stroke();
  }
  ctx.restore();

  // Soil speckles & rocky terrain variation
  for (let i = 0; i < 650; i++) {
    const x = rand() * baseCanvas.width;
    const y = rand() * baseCanvas.height;
    const r = 2 + rand() * 8;
    ctx.fillStyle =
      rand() > 0.5 ? 'rgba(195, 180, 140, 0.18)' : 'rgba(28, 35, 22, 0.22)';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Winding dirt road
  ctx.save();
  ctx.strokeStyle = '#b49c74';
  ctx.lineWidth = 24;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(20, 480);
  ctx.bezierCurveTo(250, 440, 350, 310, 560, 325);
  ctx.bezierCurveTo(740, 340, 880, 260, 1080, 195);
  ctx.stroke();

  ctx.strokeStyle = '#8b7553';
  ctx.lineWidth = 4;
  ctx.setLineDash([14, 10]);
  ctx.stroke();
  ctx.restore();

  // Secondary track heading south-east
  ctx.save();
  ctx.strokeStyle = '#a38d68';
  ctx.lineWidth = 14;
  ctx.beginPath();
  ctx.moveTo(560, 325);
  ctx.quadraticCurveTo(640, 510, 760, 740);
  ctx.stroke();
  ctx.restore();

  // Dry creek bed
  ctx.save();
  ctx.strokeStyle = '#3a4b52';
  ctx.lineWidth = 15;
  ctx.beginPath();
  ctx.moveTo(260, 20);
  ctx.bezierCurveTo(320, 190, 480, 240, 430, 490);
  ctx.bezierCurveTo(395, 620, 310, 700, 260, 770);
  ctx.stroke();
  ctx.restore();

  // Farmstead structures / barns (strong architectural corners)
  const drawBuilding = (x: number, y: number, w: number, h: number, angle: number, roof: string) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(-w / 2 + 7, -h / 2 + 7, w, h);
    ctx.fillStyle = roof;
    ctx.fillRect(-w / 2, -h / 2, w, h);
    ctx.strokeStyle = '#2a221c';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(-w / 2, -h / 2, w, h);
    // Roof ridge
    ctx.strokeStyle = 'rgba(255,255,255,0.28)';
    ctx.beginPath();
    ctx.moveTo(-w / 2, 0);
    ctx.lineTo(w / 2, 0);
    ctx.stroke();
    ctx.restore();
  };

  drawBuilding(485, 225, 92, 54, 0.14, '#a6573b');
  drawBuilding(560, 205, 44, 34, 0.14, '#8d6447');
  drawBuilding(735, 425, 76, 46, -0.25, '#9d533a');
  drawBuilding(295, 550, 68, 42, 0.42, '#8b8378');

  // Stone corral enclosure
  ctx.save();
  ctx.translate(615, 460);
  ctx.rotate(-0.18);
  ctx.strokeStyle = '#cfc4ad';
  ctx.lineWidth = 5;
  ctx.strokeRect(-55, -38, 110, 76);
  ctx.restore();

  // Olive / oak tree clusters with crisp shadows
  for (let i = 0; i < 65; i++) {
    const tx = 50 + rand() * 1000;
    const ty = 50 + rand() * 680;
    const tr = 9 + rand() * 14;
    ctx.fillStyle = 'rgba(15, 20, 12, 0.36)';
    ctx.beginPath();
    ctx.arc(tx + 5, ty + 5, tr, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = rand() > 0.4 ? '#2e4427' : '#3a532d';
    ctx.beginPath();
    ctx.arc(tx, ty, tr, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(140, 180, 95, 0.25)';
    ctx.beginPath();
    ctx.arc(tx - tr * 0.25, ty - tr * 0.25, tr * 0.45, 0, Math.PI * 2);
    ctx.fill();
  }

  // Three distinct stone wellheads (pozos) in the terrain
  const drawWellStructure = (wx: number, wy: number) => {
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.4)';
    ctx.beginPath();
    ctx.arc(wx + 3, wy + 3, 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#d5ccb8';
    ctx.beginPath();
    ctx.arc(wx, wy, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#1b2c38';
    ctx.beginPath();
    ctx.arc(wx, wy, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#6f6556';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  };

  drawWellStructure(520, 390);
  drawWellStructure(675, 275);
  drawWellStructure(410, 565);

  // Create Photo 2: cropped + rotated (+31 deg) + scaled (0.88x) + warmer tone
  const overlayCanvas = document.createElement('canvas');
  overlayCanvas.width = 760;
  overlayCanvas.height = 580;
  const octx = overlayCanvas.getContext('2d');
  if (!octx) throw new Error('No se pudo inicializar Canvas 2D');

  octx.fillStyle = '#5e5a3e';
  octx.fillRect(0, 0, overlayCanvas.width, overlayCanvas.height);

  // Sample region around (580, 385) of baseCanvas, rotated by +31 deg and scaled by 0.88
  octx.save();
  octx.translate(overlayCanvas.width / 2, overlayCanvas.height / 2);
  octx.rotate((31 * Math.PI) / 180);
  octx.scale(1.12, 1.12);
  octx.drawImage(baseCanvas, -575, -385);
  octx.restore();

  // Apply realistic lighting / season difference (warmer dry tint + contrast shift)
  octx.save();
  octx.fillStyle = 'rgba(185, 132, 62, 0.14)';
  octx.fillRect(0, 0, overlayCanvas.width, overlayCanvas.height);
  octx.restore();

  // Add subtle camera grain to Photo 2
  const imgData = octx.getImageData(0, 0, overlayCanvas.width, overlayCanvas.height);
  const d = imgData.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (rand() - 0.5) * 14;
    d[i] = Math.max(0, Math.min(255, d[i] * 1.04 + n));
    d[i + 1] = Math.max(0, Math.min(255, d[i + 1] * 0.99 + n));
    d[i + 2] = Math.max(0, Math.min(255, d[i + 2] * 0.92 + n));
  }
  octx.putImageData(imgData, 0, 0);

  const baseBlob = await canvasToBlob(baseCanvas, 'image/jpeg', 0.92);
  const overlayBlob = await canvasToBlob(overlayCanvas, 'image/jpeg', 0.92);

  return [
    new File([baseBlob], 'parcela_base_norte.jpg', { type: 'image/jpeg' }),
    new File([overlayBlob], 'dron_rotado_verano.jpg', { type: 'image/jpeg' }),
  ];
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Error generando imagen demo'));
    }, type, quality);
  });
}
