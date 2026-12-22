// Reads the live delays of our long-distance trains out of the GTFS-Realtime feed for all of Germany.
// The feed is ~17 MB with ~80,000 trips and we need a few hundred, so this walks the protobuf bytes directly
// and skips every other trip after its first few bytes. Field numbers: https://gtfs.org/realtime/proto/

function reader(buf, pos, end) {
  const r = {
    pos, end,
    varint() { // delays can be negative: those are 10 bytes long, so count beyond 32 bits
      let low = 0, high = 0, shift = 0, b;
      do {
        b = buf[r.pos++];
        if (shift < 28) low += (b & 127) * 2 ** shift; else high += (b & 127) * 2 ** (shift - 28);
        shift += 7;
      } while (b & 128);
      const v = low + high * 2 ** 28;
      return v >= 2 ** 63 ? v - 2 ** 64 : v;
    },
    int32() { // sign lives in the low 32 bits
      let v = 0, shift = 0, b;
      do { b = buf[r.pos++]; if (shift < 32) v |= (b & 127) << shift; shift += 7; } while (b & 128);
      return v;
    },
    sub() { const n = r.varint(), at = r.pos; r.pos += n; return reader(buf, at, at + n); },
    text() { const n = r.varint(), at = r.pos; r.pos += n; return new TextDecoder().decode(buf.subarray(at, at + n)); },
    skip(wire) {
      if (wire === 0) r.varint(); else if (wire === 1) r.pos += 8; else if (wire === 2) { const n = r.varint(); r.pos += n; } else if (wire === 5) r.pos += 4;
      else throw new Error(`broken feed: wire type ${wire}`);
    },
    each(on) { while (r.pos < r.end) { const tag = r.varint(), f = Math.floor(tag / 8), w = tag % 8, at = r.pos; if (!on(f, w)) { r.pos = at; r.skip(w); } } },
  };
  return r;
}

function event(r) { // StopTimeEvent: delay in seconds, or an absolute time
  let delay = null;
  r.each((f) => (f === 1 ? ((delay = r.int32()), true) : false));
  return delay;
}

/** { t: feed time, d: { tripId: [startDate, cancelled, sequence, arrival, departure, ...] } }, delays in minutes, "x" = stop skipped */
export function delays(buf, wanted) {
  const out = { t: 0, d: {} };
  const feed = reader(buf, 0, buf.length);
  feed.each((f, w) => {
    if (f === 1) { const h = feed.sub(); h.each((g) => (g === 3 ? ((out.t = h.varint()), true) : false)); return true; }
    if (f !== 2 || w !== 2) return false;
    const entity = feed.sub();
    entity.each((g) => {
      if (g !== 3) return false;
      const up = entity.sub();
      let id = null, date = "", cancelled = 0, calls = [];
      up.each((k) => {
        if (k === 1) {
          const trip = up.sub();
          trip.each((m) => {
            if (m === 1) { id = trip.text(); return true; }
            if (m === 3) { date = trip.text(); return true; }
            if (m === 4) { cancelled = trip.varint() === 3 ? 1 : 0; return true; }
            return false;
          });
          if (!wanted.has(id)) up.pos = up.end; // not ours: skip its stops
          return true;
        }
        if (k !== 2) return false;
        const s = up.sub();
        let seq = null, a = null, d = null, rel = 0;
        s.each((m) => {
          if (m === 1) seq = s.varint(); else if (m === 2) a = event(s.sub()); else if (m === 3) d = event(s.sub()); else if (m === 5) rel = s.varint(); else return false;
          return true;
        });
        if (rel === 1) calls.push(seq, "x", "x");
        else if (rel === 0 && (a !== null || d !== null)) calls.push(seq, a === null ? null : Math.round(a / 60), d === null ? null : Math.round(d / 60));
        return true;
      });
      if (wanted.has(id)) out.d[id] = [date, cancelled, ...calls];
      return true;
    });
    return true;
  });
  return out;
}
