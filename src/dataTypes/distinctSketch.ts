// ── Types ────────────────────────────────────────────────────────────────────────────────────────────────────────────

// An estimate of how many distinct values have been seen, kept in a fixed 4 KB however many there are (HyperLogLog).
// Each value's hash picks one register, and the register keeps the longest run of leading zero bits any of its values'
// hashes had. Long runs are rare, so the registers together show how many distinct values there must have been, to
// within about 2%. A value seen again changes nothing, and two sketches join by taking the larger of each register.
export type DistinctSketch = Uint8Array;

// ── Constants ────────────────────────────────────────────────────────────────────────────────────────────────────────

const REGISTER_BIT_COUNT = 12;
const REGISTER_COUNT = 2 ** REGISTER_BIT_COUNT;
const RANK_BIT_COUNT = 32 - REGISTER_BIT_COUNT; // The bits of a hash left over once its register is chosen.
const BIAS_CORRECTION = 0.7213 / (1 + 1.079 / REGISTER_COUNT); // The constant the method gives for this many registers.
const NUMBER_BITS = new Float64Array(1); // A number's 64 bits, read as two halves through 'NUMBER_HALVES'.
const NUMBER_HALVES = new Uint32Array(NUMBER_BITS.buffer, NUMBER_BITS.byteOffset, 2);
const SMALL_ESTIMATE_LIMIT = 2.5 * REGISTER_COUNT; // Below this the count of empty registers gives a closer estimate.

// ── Actions ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export function constructDistinctSketch(): DistinctSketch {
    return new Uint8Array(REGISTER_COUNT);
}

// A number is added by its value, not its text, which is far quicker than hashing its characters, and counts a number
// written two ways, such as '1' and '1.0', once.
export function addSketchValue(sketch: DistinctSketch, value: number | string): void {
    const hash = typeof value === 'number' ? hashNumber(value) : hashText(value);
    const register = hash >>> RANK_BIT_COUNT;
    const rank = Math.clz32((hash << REGISTER_BIT_COUNT) | (1 << (REGISTER_BIT_COUNT - 1))) + 1; // The set bit ends the run when every left-over bit is zero.
    if (rank > (sketch[register] ?? 0)) sketch[register] = rank;
}

// The distinct values of several sketches together, counting a value in more than one of them once.
export function estimateDistinctCount(sketches: DistinctSketch[]): number {
    if (sketches.length === 0) return 0;
    let inverseSum = 0;
    let emptyRegisterCount = 0;
    for (let register = 0; register < REGISTER_COUNT; register++) {
        let rank = 0;
        for (const sketch of sketches) rank = Math.max(rank, sketch[register] ?? 0);
        inverseSum += 2 ** -rank;
        if (rank === 0) emptyRegisterCount++;
    }
    const estimate = (BIAS_CORRECTION * REGISTER_COUNT * REGISTER_COUNT) / inverseSum;
    const isSmall = estimate <= SMALL_ESTIMATE_LIMIT && emptyRegisterCount > 0;
    return Math.round(isSmall ? REGISTER_COUNT * Math.log(REGISTER_COUNT / emptyRegisterCount) : estimate);
}

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────────────────────────────

// A 32-bit hash (FNV-1a, then the last step of MurmurHash3), whose bits are spread evenly enough for the estimate.
function hashText(text: string): number {
    let hash = 0x81_1c_9d_c5;
    for (let index = 0; index < text.length; index++) hash = Math.imul(hash ^ (text.codePointAt(index) ?? 0), 0x01_00_01_93);
    return mixHash(hash);
}

// The two halves of the number's 64 bits, mixed the same way.
function hashNumber(value: number): number {
    NUMBER_BITS[0] = value;
    return mixHash(Math.imul((NUMBER_HALVES[0] ?? 0) ^ 0x81_1c_9d_c5, 0x01_00_01_93) ^ (NUMBER_HALVES[1] ?? 0));
}

function mixHash(startHash: number): number {
    let hash = startHash;
    hash ^= hash >>> 16;
    hash = Math.imul(hash, 0x85_eb_ca_6b);
    hash ^= hash >>> 13;
    hash = Math.imul(hash, 0xc2_b2_ae_35);
    return (hash ^ (hash >>> 16)) >>> 0;
}
