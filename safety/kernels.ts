// The arithmetic of the on-device safety filter, in AssemblyScript: matrix
// products, softmax, GELU and layer norm on 32-bit floats with WebAssembly
// SIMD. No imports but the memory, no allocation, no I/O: the caller
// (src/safety/engine.ts) lays out the memory and passes byte addresses.
// Build: npm run build:kernels → safety/kernels.wasm (the Safari build packages it).

/** Packs a row-major k×n matrix into panels of 8 columns. */
export function pack(k: i32, n: i32, src: usize, stride: i32, dst: usize): void {
  for (let j = 0; j < n; j += 8) {
    const w = min(8, n - j);
    for (let p = 0; p < k; p++) {
      const s = src + (((p * stride + j) as usize) << 2);
      if (w == 8) {
        v128.store(dst, v128.load(s));
        v128.store(dst, v128.load(s, 16), 16);
      } else {
        for (let c = 0; c < 8; c++) f32.store(dst + ((c as usize) << 2), c < w ? f32.load(s + ((c as usize) << 2)) : 0);
      }
      dst += 32;
    }
  }
}

/** The same panels from the transpose: source rows are the n columns. */
export function packT(k: i32, n: i32, src: usize, stride: i32, dst: usize): void {
  for (let j = 0; j < n; j += 8) {
    const w = min(8, n - j);
    for (let p = 0; p < k; p++) {
      for (let c = 0; c < 8; c++) {
        f32.store(dst + ((c as usize) << 2), c < w ? f32.load(src + ((((j + c) * stride + p) as usize) << 2)) : 0);
      }
      dst += 32;
    }
  }
}

// @ts-ignore: decorator
@inline
function put(c: usize, w: i32, lo: v128, hi: v128): void {
  if (w >= 8) {
    v128.store(c, lo);
    v128.store(c, hi, 16);
    return;
  }
  if (w >= 4) { v128.store(c, lo); lo = hi; c += 16; w -= 4; }
  if (w > 0) f32.store(c, f32x4.extract_lane(lo, 0));
  if (w > 1) f32.store(c, f32x4.extract_lane(lo, 1), 4);
  if (w > 2) f32.store(c, f32x4.extract_lane(lo, 2), 8);
}

/** C (m×n) = A (m×k) · B (k×n, packed). lda and ldc are row strides in floats. */
export function gemm(m: i32, k: i32, n: i32, a: usize, lda: i32, b: usize, c: usize, ldc: i32): void {
  const la = (lda as usize) << 2;
  const lc = (ldc as usize) << 2;
  for (let j = 0; j < n; j += 8) {
    const panel = b + (((j * k) as usize) << 2);
    const w = n - j;
    const cj = c + ((j as usize) << 2);
    let i = 0;
    for (; i + 4 <= m; i += 4) {
      let a0 = a + (i as usize) * la, a1 = a0 + la, a2 = a1 + la, a3 = a2 + la, p = panel;
      let r00 = f32x4.splat(0), r01 = r00, r10 = r00, r11 = r00, r20 = r00, r21 = r00, r30 = r00, r31 = r00;
      for (let q = 0; q < k; q++) {
        const b0 = v128.load(p), b1 = v128.load(p, 16);
        const x0 = v128.load32_splat(a0);
        r00 = f32x4.add(r00, f32x4.mul(x0, b0)); r01 = f32x4.add(r01, f32x4.mul(x0, b1));
        const x1 = v128.load32_splat(a1);
        r10 = f32x4.add(r10, f32x4.mul(x1, b0)); r11 = f32x4.add(r11, f32x4.mul(x1, b1));
        const x2 = v128.load32_splat(a2);
        r20 = f32x4.add(r20, f32x4.mul(x2, b0)); r21 = f32x4.add(r21, f32x4.mul(x2, b1));
        const x3 = v128.load32_splat(a3);
        r30 = f32x4.add(r30, f32x4.mul(x3, b0)); r31 = f32x4.add(r31, f32x4.mul(x3, b1));
        a0 += 4; a1 += 4; a2 += 4; a3 += 4; p += 32;
      }
      const ci = cj + (i as usize) * lc;
      put(ci, w, r00, r01); put(ci + lc, w, r10, r11); put(ci + lc * 2, w, r20, r21); put(ci + lc * 3, w, r30, r31);
    }
    for (; i < m; i++) {
      let a0 = a + (i as usize) * la, p = panel;
      let r0 = f32x4.splat(0), r1 = r0;
      for (let q = 0; q < k; q++) {
        const x = v128.load32_splat(a0);
        r0 = f32x4.add(r0, f32x4.mul(x, v128.load(p))); r1 = f32x4.add(r1, f32x4.mul(x, v128.load(p, 16)));
        a0 += 4; p += 32;
      }
      put(cj + (i as usize) * lc, w, r0, r1);
    }
  }
}

/** Adds one row vector to every row. */
export function addRow(m: i32, n: i32, x: usize, b: usize): void {
  for (let i = 0; i < m; i++) { add(n, x, b); x += (n as usize) << 2; }
}

/** a += b */
export function add(n: i32, a: usize, b: usize): void {
  let i = 0;
  for (; i + 4 <= n; i += 4) { v128.store(a, f32x4.add(v128.load(a), v128.load(b))); a += 16; b += 16; }
  for (; i < n; i++) { f32.store(a, f32.load(a) + f32.load(b)); a += 4; b += 4; }
}

// @ts-ignore: decorator
@inline
function exp4(x: v128): v128 {
  x = f32x4.min(f32x4.max(x, f32x4.splat(-87)), f32x4.splat(88));
  const fx = f32x4.floor(f32x4.add(f32x4.mul(x, f32x4.splat(1.44269504088896341)), f32x4.splat(0.5)));
  x = f32x4.sub(x, f32x4.mul(fx, f32x4.splat(0.693359375)));
  x = f32x4.sub(x, f32x4.mul(fx, f32x4.splat(-2.12194440e-4)));
  let y = f32x4.splat(1.9875691500e-4);
  y = f32x4.add(f32x4.mul(y, x), f32x4.splat(1.3981999507e-3));
  y = f32x4.add(f32x4.mul(y, x), f32x4.splat(8.3334519073e-3));
  y = f32x4.add(f32x4.mul(y, x), f32x4.splat(4.1665795894e-2));
  y = f32x4.add(f32x4.mul(y, x), f32x4.splat(1.6666665459e-1));
  y = f32x4.add(f32x4.mul(y, x), f32x4.splat(5.0000001201e-1));
  y = f32x4.add(f32x4.add(f32x4.mul(y, f32x4.mul(x, x)), x), f32x4.splat(1));
  const e = i32x4.shl(i32x4.add(i32x4.trunc_sat_f32x4_s(fx), i32x4.splat(127)), 23);
  return f32x4.mul(y, e);
}

/** Softmax of every row of x·scale, in place. */
export function softmax(m: i32, n: i32, x: usize, stride: i32, scale: f32): void {
  const s4 = f32x4.splat(scale);
  for (let i = 0; i < m; i++) {
    const row = x + (((i * stride) as usize) << 2);
    let top = f32.load(row);
    for (let j = 1; j < n; j++) top = max(top, f32.load(row + ((j as usize) << 2)));
    const t4 = f32x4.splat(top);
    let sum4 = f32x4.splat(0), j = 0, sum: f32 = 0;
    for (; j + 4 <= n; j += 4) {
      const p = row + ((j as usize) << 2);
      const e = exp4(f32x4.mul(f32x4.sub(v128.load(p), t4), s4));
      v128.store(p, e);
      sum4 = f32x4.add(sum4, e);
    }
    sum = f32x4.extract_lane(sum4, 0) + f32x4.extract_lane(sum4, 1) + f32x4.extract_lane(sum4, 2) + f32x4.extract_lane(sum4, 3);
    for (; j < n; j++) {
      const p = row + ((j as usize) << 2);
      const e = f32x4.extract_lane(exp4(f32x4.splat((f32.load(p) - top) * scale)), 0);
      f32.store(p, e);
      sum += e;
    }
    const inv: f32 = 1 / sum, i4 = f32x4.splat(inv);
    j = 0;
    for (; j + 4 <= n; j += 4) { const p = row + ((j as usize) << 2); v128.store(p, f32x4.mul(v128.load(p), i4)); }
    for (; j < n; j++) { const p = row + ((j as usize) << 2); f32.store(p, f32.load(p) * inv); }
  }
}

// @ts-ignore: decorator
@inline
function gelu4(x: v128): v128 {
  // x/2 · (1 + erf(x/√2)), with erf by Abramowitz and Stegun 7.1.26 (error below 2e-7).
  const z = f32x4.mul(x, f32x4.splat(0.70710678118));
  const u = f32x4.abs(z);
  const t = f32x4.div(f32x4.splat(1), f32x4.add(f32x4.splat(1), f32x4.mul(u, f32x4.splat(0.3275911))));
  let y = f32x4.splat(1.061405429);
  y = f32x4.add(f32x4.mul(y, t), f32x4.splat(-1.453152027));
  y = f32x4.add(f32x4.mul(y, t), f32x4.splat(1.421413741));
  y = f32x4.add(f32x4.mul(y, t), f32x4.splat(-0.284496736));
  y = f32x4.add(f32x4.mul(y, t), f32x4.splat(0.254829592));
  y = f32x4.mul(y, t);
  const r = f32x4.sub(f32x4.splat(1), f32x4.mul(y, exp4(f32x4.neg(f32x4.mul(u, u)))));
  const erf = v128.bitselect(f32x4.neg(r), r, f32x4.lt(z, f32x4.splat(0)));
  return f32x4.mul(f32x4.mul(x, f32x4.splat(0.5)), f32x4.add(f32x4.splat(1), erf));
}

export function gelu(n: i32, x: usize): void {
  let i = 0;
  for (; i + 4 <= n; i += 4) { v128.store(x, gelu4(v128.load(x))); x += 16; }
  for (; i < n; i++) { f32.store(x, f32x4.extract_lane(gelu4(f32x4.splat(f32.load(x))), 0)); x += 4; }
}

/** out = (x − mean) / √(var + eps) · g + b for every row. d is a multiple of 4. */
export function layerNorm(m: i32, d: i32, x: usize, g: usize, b: usize, out: usize, eps: f32): void {
  const inv: f32 = 1 / (d as f32);
  for (let i = 0; i < m; i++) {
    let s = f32x4.splat(0);
    for (let j = 0; j < d; j += 4) s = f32x4.add(s, v128.load(x + ((j as usize) << 2)));
    const mean = (f32x4.extract_lane(s, 0) + f32x4.extract_lane(s, 1) + f32x4.extract_lane(s, 2) + f32x4.extract_lane(s, 3)) * inv;
    const m4 = f32x4.splat(mean);
    s = f32x4.splat(0);
    for (let j = 0; j < d; j += 4) { const v = f32x4.sub(v128.load(x + ((j as usize) << 2)), m4); s = f32x4.add(s, f32x4.mul(v, v)); }
    const variance = (f32x4.extract_lane(s, 0) + f32x4.extract_lane(s, 1) + f32x4.extract_lane(s, 2) + f32x4.extract_lane(s, 3)) * inv;
    const r4 = f32x4.splat(1 / Mathf.sqrt(variance + eps));
    for (let j = 0; j < d; j += 4) {
      const o = (j as usize) << 2;
      v128.store(out + o, f32x4.add(f32x4.mul(f32x4.mul(f32x4.sub(v128.load(x + o), m4), r4), v128.load(g + o)), v128.load(b + o)));
    }
    x += (d as usize) << 2; out += (d as usize) << 2;
  }
}
