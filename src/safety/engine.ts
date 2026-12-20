// Runs the two small models of the on-device safety filter: a picture
// classifier and a prompt classifier, both transformer encoders, on the kernels
// in safety/kernels.ts. Nothing here talks to the network: the caller passes
// the bytes of the packaged files.

interface Kernels {
  pack(k: number, n: number, src: number, stride: number, dst: number): void;
  packT(k: number, n: number, src: number, stride: number, dst: number): void;
  gemm(m: number, k: number, n: number, a: number, lda: number, b: number, c: number, ldc: number): void;
  addRow(m: number, n: number, x: number, b: number): void;
  add(n: number, a: number, b: number): void;
  softmax(m: number, n: number, x: number, stride: number, scale: number): void;
  gelu(n: number, x: number): void;
  layerNorm(m: number, d: number, x: number, g: number, b: number, out: number, eps: number): void;
}

interface TensorInfo {
  name: string;
  shape: number[];
  /** 32: floats. 4, 6 or 8: whole numbers with one scale per row in front. */
  bits: number;
  at: number;
}

interface ModelHeader {
  kind: 'image' | 'text';
  dim: number;
  heads: number;
  layers: number;
  ff: number;
  labels: string[];
  tensors: TensorInfo[];
  /** Image model. */
  size?: number;
  patch?: number;
  /** Text model. */
  embed?: number;
  length?: number;
}

const PAGE = 65536;

/** A model file: `WSF1`, the header's length, a JSON header, then the numbers. */
export class ModelFile {
  readonly header: ModelHeader;
  private readonly body: Uint8Array;
  private readonly byName: Map<string, TensorInfo>;

  constructor(bytes: Uint8Array) {
    if (String.fromCharCode(...bytes.subarray(0, 4)) !== 'WSF1') throw new Error('Not a safety model file.');
    const length = new DataView(bytes.buffer, bytes.byteOffset).getUint32(4, true);
    this.header = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + length))) as ModelHeader;
    // Copied once, so that every float array starts on a multiple of four.
    this.body = bytes.slice(8 + length);
    this.byName = new Map(this.header.tensors.map(tensor => [tensor.name, tensor]));
  }

  info(name: string): TensorInfo {
    const tensor = this.byName.get(name);
    if (!tensor) throw new Error(`The safety model has no ${name}.`);
    return tensor;
  }

  /** Writes one row of a table as floats. */
  row(name: string, index: number, out: Float32Array): void {
    const { shape, bits, at } = this.info(name);
    const rows = shape[0] as number;
    const columns = shape[1] as number;
    const scale = new DataView(this.body.buffer, at + index * 4).getFloat32(0, true);
    const data = at + rows * 4;
    const first = index * columns;
    if (bits === 8) {
      for (let c = 0; c < columns; c++) out[c] = ((this.body[data + first + c] as number) << 24 >> 24) * scale;
    } else if (bits === 4) {
      for (let c = 0; c < columns; c++) {
        const byte = this.body[data + ((first + c) >> 1)] as number;
        out[c] = ((((first + c) & 1) ? byte >> 4 : byte & 15) - 8) * scale;
      }
    } else {
      for (let c = 0; c < columns; c++) {
        const n = first + c;
        const group = data + (n >> 2) * 3;
        const word = (this.body[group] as number) | (this.body[group + 1] as number) << 8 | (this.body[group + 2] as number) << 16;
        out[c] = ((word >> ((n & 3) * 6) & 63) - 32) * scale;
      }
    }
  }

  floats(name: string): Float32Array {
    const { shape, bits, at } = this.info(name);
    const count = shape.reduce((product, size) => product * size, 1);
    if (bits === 32) return new Float32Array(this.body.buffer, at, count);
    const columns = shape[1] as number;
    const out = new Float32Array(count);
    for (let r = 0; r < (shape[0] as number); r++) this.row(name, r, out.subarray(r * columns, (r + 1) * columns));
    return out;
  }
}

interface LayerAddresses {
  n1g: number; n1b: number; qkv: number; qkvb: number; out: number; outb: number;
  n2g: number; n2b: number; up: number; upb: number; down: number; downb: number;
}

/** A pre-norm transformer encoder with its weights in WebAssembly memory. */
class Encoder {
  protected readonly k: Kernels;
  protected readonly memory: WebAssembly.Memory;
  private top = 1024;
  private readonly layers: LayerAddresses[] = [];
  private readonly eps: number;
  protected readonly dim: number;
  private readonly heads: number;
  private readonly ff: number;
  protected x = 0;
  private norm = 0;
  private qkv = 0;
  private part = 0;
  private scores = 0;
  private panel = 0;
  private wide = 0;
  private finalG = 0;
  private finalB = 0;

  constructor(module: WebAssembly.Module, protected readonly file: ModelFile, private readonly maxTokens: number) {
    const { dim, heads, layers, ff, tensors } = file.header;
    this.dim = dim;
    this.heads = heads;
    this.ff = ff;
    this.eps = file.header.kind === 'image' ? 1e-6 : 1e-5;
    const T = maxTokens + 8;
    const weights = tensors.reduce((sum, tensor) => sum + (tensor.name === 'emb' ? 0 : tensor.shape.reduce((p, n) => p * n, 1) + 16 * (tensor.shape[1] ?? 1)), 0);
    const work = T * dim * 8 + T * (T + 8) * 3 + T * ff + 4096;
    this.memory = new WebAssembly.Memory({ initial: Math.ceil((weights + work) * 4 / PAGE) + 4 });
    this.k = new WebAssembly.Instance(module, { env: { memory: this.memory } }).exports as unknown as Kernels;
    const hd = dim / heads;
    for (let i = 0; i < layers; i++) {
      this.layers.push({
        n1g: this.vector(`b${i}.n1.w`), n1b: this.vector(`b${i}.n1.b`),
        qkv: this.matrix(`b${i}.qkv.w`), qkvb: this.vector(`b${i}.qkv.b`),
        out: this.matrix(`b${i}.out.w`), outb: this.vector(`b${i}.out.b`),
        n2g: this.vector(`b${i}.n2.w`), n2b: this.vector(`b${i}.n2.b`),
        up: this.matrix(`b${i}.up.w`), upb: this.vector(`b${i}.up.b`),
        down: this.matrix(`b${i}.down.w`), downb: this.vector(`b${i}.down.b`),
      });
    }
    this.finalG = this.vector('norm.w');
    this.finalB = this.vector('norm.b');
    this.x = this.room(T * dim);
    this.norm = this.room(T * dim);
    this.qkv = this.room(T * dim * 3);
    this.part = this.room(T * dim);
    this.wide = this.room(T * ff);
    this.scores = this.room(T * (T + 8));
    this.panel = this.room((T + 8) * Math.max(T, hd + 8));
  }

  /** Room for `count` floats, on a 16-byte boundary. */
  protected room(count: number): number {
    const at = this.top;
    this.top = (at + count * 4 + 15) & ~15;
    if (this.top > this.memory.buffer.byteLength) this.memory.grow(Math.ceil((this.top - this.memory.buffer.byteLength) / PAGE));
    return at;
  }

  protected view(at: number, count: number): Float32Array {
    return new Float32Array(this.memory.buffer, at, count);
  }

  protected vector(name: string): number {
    const values = this.file.floats(name);
    const at = this.room(values.length);
    this.view(at, values.length).set(values);
    return at;
  }

  /** A weight matrix (outputs × inputs), packed for gemm. */
  protected matrix(name: string): number {
    const [outputs, inputs] = this.file.info(name).shape as [number, number];
    const size = Math.ceil(outputs / 8) * 8 * inputs;
    const at = this.room(size);
    // Packed here rather than by the kernel, so the plain copy never needs WebAssembly memory.
    const values = this.file.floats(name);
    const target = this.view(at, size);
    for (let j = 0, n = 0; j < outputs; j += 8) {
      for (let p = 0; p < inputs; p++) for (let c = 0; c < 8; c++) target[n++] = j + c < outputs ? (values[(j + c) * inputs + p] as number) : 0;
    }
    return at;
  }

  /** Runs the layers on `tokens` rows at `x`; the normalized result is at the returned address. */
  protected encode(tokens: number): number {
    if (tokens > this.maxTokens) throw new Error('Too many tokens for the safety model.');
    const { k, dim, heads, ff, x, norm, qkv, part, scores, panel, wide } = this;
    const hd = dim / heads;
    const scale = hd ** -0.5;
    for (const layer of this.layers) {
      k.layerNorm(tokens, dim, x, layer.n1g, layer.n1b, norm, this.eps);
      k.gemm(tokens, dim, dim * 3, norm, dim, layer.qkv, qkv, dim * 3);
      k.addRow(tokens, dim * 3, qkv, layer.qkvb);
      for (let h = 0; h < heads; h++) {
        const at = qkv + h * hd * 4;
        k.packT(hd, tokens, at + dim * 4, dim * 3, panel);
        k.gemm(tokens, hd, tokens, at, dim * 3, panel, scores, tokens + 8);
        k.softmax(tokens, tokens, scores, tokens + 8, scale);
        k.pack(tokens, hd, at + dim * 8, dim * 3, panel);
        k.gemm(tokens, tokens, hd, scores, tokens + 8, panel, part + h * hd * 4, dim);
      }
      k.gemm(tokens, dim, dim, part, dim, layer.out, norm, dim);
      k.addRow(tokens, dim, norm, layer.outb);
      k.add(tokens * dim, x, norm);
      k.layerNorm(tokens, dim, x, layer.n2g, layer.n2b, norm, this.eps);
      k.gemm(tokens, dim, ff, norm, dim, layer.up, wide, ff);
      k.addRow(tokens, ff, wide, layer.upb);
      k.gelu(tokens * ff, wide);
      k.gemm(tokens, ff, dim, wide, ff, layer.down, norm, dim);
      k.addRow(tokens, dim, norm, layer.downb);
      k.add(tokens * dim, x, norm);
    }
    k.layerNorm(tokens, dim, x, this.finalG, this.finalB, norm, this.eps);
    return norm;
  }
}

/** Scores a picture for nudity and sexual content: 0 (none) to 1. */
export class ImageModel extends Encoder {
  readonly size: number;
  private readonly patch: number;
  private readonly patches: number;
  private readonly pixels: number;
  private readonly patchW: number;
  private readonly patchB: number;
  private readonly pos: number;
  private readonly cls: Float32Array;
  private readonly head: Float32Array;
  private readonly headB: Float32Array;

  constructor(module: WebAssembly.Module, file: ModelFile) {
    const size = file.header.size ?? 384;
    const patch = file.header.patch ?? 16;
    const patches = (size / patch) ** 2;
    super(module, file, patches + 1);
    this.size = size;
    this.patch = patch;
    this.patches = patches;
    this.patchW = this.matrix('patch.w');
    this.patchB = this.vector('patch.b');
    this.pos = this.vector('pos');
    this.cls = file.floats('cls');
    this.head = file.floats('head.w');
    this.headB = file.floats('head.b');
    this.pixels = this.room(patches * patch * patch * 3);
  }

  /** `rgba`: size × size pixels, four bytes each. */
  score(rgba: Uint8ClampedArray | Uint8Array): number {
    const { size, patch, patches, dim, k } = this;
    const side = size / patch;
    const area = patch * patch;
    const input = this.view(this.pixels, patches * area * 3);
    for (let p = 0; p < patches; p++) {
      const top = Math.floor(p / side) * patch;
      const left = (p % side) * patch;
      for (let y = 0; y < patch; y++) {
        for (let x = 0; x < patch; x++) {
          const from = ((top + y) * size + left + x) * 4;
          const to = p * area * 3 + y * patch + x;
          input[to] = (rgba[from] as number) / 127.5 - 1;
          input[to + area] = (rgba[from + 1] as number) / 127.5 - 1;
          input[to + area * 2] = (rgba[from + 2] as number) / 127.5 - 1;
        }
      }
    }
    const tokens = patches + 1;
    this.view(this.x, dim).set(this.cls);
    k.gemm(patches, area * 3, dim, this.pixels, area * 3, this.patchW, this.x + dim * 4, dim);
    k.addRow(patches, dim, this.x + dim * 4, this.patchB);
    k.add(tokens * dim, this.x, this.pos);
    const out = this.view(this.encode(tokens), dim);
    const logits = [0, 1].map(label => {
      let sum = this.headB[label] as number;
      for (let i = 0; i < dim; i++) sum += (out[i] as number) * (this.head[label * dim + i] as number);
      return sum;
    }) as [number, number];
    return 1 / (1 + Math.exp(logits[1] - logits[0]));
  }
}

/** Scores a short text for each kind of content the filter knows. */
export class TextModel extends Encoder {
  readonly labels: string[];
  readonly length: number;
  private readonly embed: number;
  private readonly rows: number;
  private readonly projW: number;
  private readonly projB: number;
  private readonly pos: number;
  private readonly head: Float32Array;
  private readonly headB: Float32Array;

  constructor(module: WebAssembly.Module, file: ModelFile) {
    const length = file.header.length ?? 112;
    super(module, file, length);
    this.length = length;
    this.labels = file.header.labels;
    this.embed = file.header.embed ?? 128;
    this.projW = this.matrix('proj.w');
    this.projB = this.vector('proj.b');
    this.pos = this.vector('pos');
    this.head = file.floats('head.w');
    this.headB = file.floats('head.b');
    this.rows = this.room(length * this.embed);
  }

  /** `ids`: 1 to `length` token numbers. One score from 0 to 1 for each label. */
  score(ids: readonly number[]): number[] {
    const { dim, embed, k } = this;
    const tokens = ids.length;
    for (let i = 0; i < tokens; i++) this.file.row('emb', ids[i] as number, this.view(this.rows + i * embed * 4, embed));
    k.gemm(tokens, embed, dim, this.rows, embed, this.projW, this.x, dim);
    k.addRow(tokens, dim, this.x, this.projB);
    k.add(tokens * dim, this.x, this.pos);
    const out = this.view(this.encode(tokens), tokens * dim);
    const pooled = new Float32Array(dim * 2);
    for (let c = 0; c < dim; c++) {
      let sum = 0;
      let top = -Infinity;
      for (let t = 0; t < tokens; t++) {
        const value = out[t * dim + c] as number;
        sum += value;
        if (value > top) top = value;
      }
      pooled[c] = sum / tokens;
      pooled[dim + c] = top;
    }
    return this.labels.map((_, label) => {
      let sum = this.headB[label] as number;
      for (let i = 0; i < dim * 2; i++) sum += (pooled[i] as number) * (this.head[label * dim * 2 + i] as number);
      return 1 / (1 + Math.exp(-sum));
    });
  }
}
