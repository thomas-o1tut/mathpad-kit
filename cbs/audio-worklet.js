// Low-latency ring buffer for relay-mode audio.
class CloudloafSink extends AudioWorkletProcessor {
  constructor() {
    super();
    this.size = sampleRate * 2;
    this.left = new Float32Array(this.size);
    this.right = new Float32Array(this.size);
    this.read = 0;
    this.write = 0;
    this.fill = 0;
    this.primed = false;
    this.port.onmessage = (e) => this.push(e.data[0], e.data[1]);
  }

  push(l, r) {
    const n = l.length;
    for (let i = 0; i < n; i++) {
      this.left[this.write] = l[i];
      this.right[this.write] = r[i];
      this.write = (this.write + 1) % this.size;
    }
    this.fill += n;
    const max = sampleRate * 0.16;
    if (this.fill > max) {
      const drop = this.fill - Math.floor(sampleRate * 0.06);
      this.read = (this.read + drop) % this.size;
      this.fill -= drop;
    }
  }

  process(inputs, outputs) {
    const out = outputs[0];
    const l = out[0];
    const r = out[1] || out[0];
    const n = l.length;
    if (!this.primed) {
      if (this.fill < sampleRate * 0.04) return true;
      this.primed = true;
    }
    for (let i = 0; i < n; i++) {
      if (this.fill > 0) {
        l[i] = this.left[this.read];
        r[i] = this.right[this.read];
        this.read = (this.read + 1) % this.size;
        this.fill--;
      } else {
        this.primed = false;
        break;
      }
    }
    return true;
  }
}

registerProcessor('cbs-sink', CloudloafSink);
