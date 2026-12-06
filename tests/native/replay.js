import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';

import { openEmulator } from './unicorn-backend.js';

const stack = 0x80_00_00;
const ret = Buffer.from([0xC3]);
const load32 = Buffer.from('8b0502000000c390', 'hex');
const load64 = Buffer.from('488b0501000000c3', 'hex');

/**
 * Pack signed or unsigned 32-bit fixture operands.
 *
 * @param {...number} values - Consecutive words.
 * @returns {Buffer} Packed little-endian words.
 */
function words(...values) {
    const bytes = Buffer.alloc(4 * values.length);

    for (const [index, value] of values.entries()) {
        bytes.writeUInt32LE(value >>> 0, 4 * index);
    }

    return bytes;
}

/**
 * Pack x64 guest pointers.
 *
 * @param {...number} values - Consecutive addresses.
 * @returns {Buffer} Packed little-endian pointers.
 */
function pointers(...values) {
    const bytes = Buffer.alloc(8 * values.length);

    for (const [index, value] of values.entries()) {
        bytes.writeBigUInt64LE(BigInt(value), 8 * index);
    }

    return bytes;
}

/**
 * Set up the instruction slices and mock data for an authenticated DOS2 image.
 *
 * @param {object} image - Result of mapping the fingerprinted PE.
 * @param {object} build - Matching replay layout.
 * @returns {Promise<object>} Replay operations and emulator teardown.
 */
export async function createReplay(image, build) {
    const { base, bytes, sizeOfImage } = image;
    const { classic, boost: boostRva, roundImport, ceil, variance, packet: packetSlice, ability: abilitySlice } = build;
    const uc = await openEmulator();
    const { read, write, get, set, getFloat, setFloat, close } = uc;
    const patched = new Set();
    const callback = stack + 0x10_00;
    const weaponCode = classic ? [0x1_8C_8B_90, 0x2F_A4_60, 0x1_8C_8E_9D] : [0x1_CC_6D_00, 0x32_B2_50, 0x1_CC_6F_D3];
    const itemOffset = classic ? 0x2_38 : 0x2_30;
    const partOffset = classic ? 0x1_A8 : 0x1_B0;

    try {
        uc.map(base, sizeOfImage);
        write(base, bytes);
        uc.map(stack, 0x20_00);
        write(base + roundImport, pointers(callback));
        write(callback, ret);
        write(base + ceil, ret);
        uc.hook(callback, () => {
            const value = getFloat('XMM0');

            setFloat('XMM0', value >= 0 ? Math.floor(value + 0.5) : Math.ceil(value - 0.5));
        });
        uc.hook(base + ceil, () => setFloat('XMM0', Math.ceil(getFloat('XMM0'))));
    } catch (error) {
        close();
        throw error;
    }

    /**
     * Set a fixture return value via data so translated WASM blocks can stay cached.
     *
     * @param {number} address - Mapped helper entry (absolute guest address).
     * @param {Buffer} value - EAX or RAX bytes to load.
     */
    function stub(address, value) {
        if (!patched.has(address)) {
            write(address, value.length === 8 ? load64 : load32);
            patched.add(address);
        }

        write(address + 8, value);
    }

    /**
     * Run a bounded instruction slice and verify its intended stop.
     *
     * @param {number} start - Entry RVA.
     * @param {number} end - Exit RVA (negative for an absolute guest sentinel below the image).
     * @param {number} count - Maximum instructions.
     * @param {number} [rsp] - Expected unchanged stack pointer when the reference checks it.
     */
    function run(start, end, count, rsp) {
        const until = base + end;

        uc.run(base + start, until, count);
        assert.equal(get('RIP'), until, `slice 0x${start.toString(16)} stopped before its expected RIP`);

        if (rsp !== undefined) {
            assert.equal(get('RSP'), rsp, `slice 0x${start.toString(16)} changed RSP`);
        }
    }

    /**
     * Step a bounded branch until it reaches a recognized destination.
     *
     * @param {number} start - Entry RVA.
     * @param {number} yes - Taken-branch exit RVA.
     * @param {number} no - Other exit RVA.
     * @param {number} limit - Maximum single steps.
     */
    function stepBranch(start, yes, no, limit) {
        let next = start;

        for (let i = 0; i < limit; i += 1) {
            uc.run(base + next, 0, 1);
            next = get('RIP') - base;

            if (next === yes || next === no) {
                return;
            }
        }

        assert.fail(`branch 0x${start.toString(16)} did not reach either exit`);
    }

    /**
     * Run the positive-damage ability modifier.
     *
     * @param {number} damage - Base packet amount.
     * @param {number} ability - Ability boost percent.
     * @param {number} rsp - Expected stack pointer.
     * @returns {number} Resulting amount.
     */
    function applyAbility(damage, ability, rsp) {
        if (damage <= 0 || !ability) {
            return damage;
        }

        const destination = stack + 0x5_00;

        write(destination, words(damage));
        set('RSI', destination);
        set('EBX', damage);
        setFloat('XMM2', ability);
        setFloat('XMM7', 100);
        run(...abilitySlice, 64, rsp);

        return read(destination, 4).readInt32LE();
    }

    /**
     * Replay all variance rolls of one packet.
     *
     * @param {number[]} values - Packet fixture in Python reference order.
     * @returns {number[]} Minimum and maximum observed packet values.
     */
    function packet([damage, multiplier, spread, attribute, extra1, extra2, boost, ability]) {
        const rsp = stack + 0x2_00;
        const results = [];

        for (let roll = 0; roll <= spread; roll += 1) {
            set('RSP', rsp);
            set('R12', 1);
            set('R13', 1);
            set('EDI', spread);
            set('EBX', extra2);
            set('XMM6', roll);
            setFloat('XMM8', 1);
            stub(base + boostRva, words(boost));
            write(rsp + 0x30, words(damage));
            write(rsp + 0x38, words(extra1));
            write(rsp + 0xF8, words(multiplier));
            run(...variance, 64, rsp);
            setFloat('XMM8', attribute);
            run(...packetSlice, 128, rsp);
            results.push(applyAbility(get('R15D'), ability, rsp));
        }

        return [Math.min(...results), Math.max(...results)];
    }

    /**
     * Replay a single weapon's range, roll bounds, midpoint and skill endpoint.
     *
     * @param {number[]} values - Endpoints and modifiers in the reference order.
     * @returns {object} Ranges and observed roll operands.
     */
    function weapon([low, high, bonus, percent, skill, ability]) {
        const [start, getBase, end] = weaponCode;
        const [midStart, midEnd] = classic ? [0x1_8B_F4_2D, 0x1_8B_F4_40] : [0x1_CB_D5_B9, 0x1_CB_D5_D7];
        const [skillStart, skillEnd] = classic ? [0x1_8E_40_2B, 0x1_8E_40_50] : [0x1_CA_70_D2, 0x1_CA_70_F8];
        const rsp = stack + 0x2_08;
        const item = stack + 0x6_00;
        const part = stack + 0x9_00;
        const out = stack + 0xC_00;
        const begin = rsp + 0x3_80;

        write(item, Buffer.alloc(0x3_00));
        write(part, Buffer.alloc(0x2_00));
        write(out, Buffer.alloc(0x1_00));
        write(begin, pointers(part));
        write(item + itemOffset, pointers(begin, begin + 8));
        write(part + partOffset, words(1, low, high, bonus, percent));
        stub(base + getBase, pointers(part));
        set('RSP', rsp);
        set('RCX', item);
        set('RDX', out);
        set('R8', 0);
        run(start, end, 1_000);
        const count = read(out + 0x60, 4).readUInt32LE();
        const rolls = [];

        if (!count) {
            return { range: [0, 0, 0, 0], rolls };
        }

        assert.equal(count, 1);
        const endpoints = read(out, 8);
        const nativeLow = endpoints.readInt32LE();
        const nativeHigh = endpoints.readInt32LE(4);
        const [rollStart, rollEnd] = classic ? [0x1_8B_F3_E7, 0x1_8B_F3_F5] : [0x1_CB_D5_68, 0x1_CB_D5_75];
        const width = nativeHigh - nativeLow + 1;

        for (const [random, expected] of [[0, nativeLow], [width - 1, nativeHigh], [width, nativeLow]]) {
            set('EAX', random);
            set('RBP', out);
            set('R14', out);
            set('R15', classic ? width : out);
            set('R12', classic ? 0 : width);
            run(rollStart, rollEnd, 24);
            rolls.push({ random, width, expected, observed: get(classic ? 'EDX' : 'ECX') });
        }

        set('RSP', rsp);

        for (const register of ['RAX', 'RCX', 'R8']) {
            set(register, out);
        }

        run(midStart, midEnd, 24);
        const middle = applyAbility(classic ? get('EDX') : read(rsp + 0x28, 4).readInt32LE(), ability, rsp);

        set('RSP', rsp);
        set('RBP', rsp + 0x1_00);
        set('EAX', nativeHigh);
        set('ESI', nativeHigh);
        write(rsp + (classic ? 0x80 : 0x60), words(skill));
        run(skillStart, skillEnd, 24);

        return { range: [nativeLow, nativeHigh, middle, get('EAX')], rolls };
    }

    /**
     * Resolve one packet through target adjustment and armour.
     *
     * @param {number} value - Incoming amount.
     * @param {number} adjustment - Target adjustment percent.
     * @param {number} resistance - Target resistance percent.
     * @param {number} kind - Engine damage kind.
     * @param {number} physical - Available physical armour.
     * @param {number} magic - Available magic armour.
     * @returns {object} Damage, absorption, vitality and healing.
     */
    function target(value, adjustment, resistance, kind, physical, magic) {
        const [start, fetch, end, register] = classic ? [0x1_4A_75_32, 0x1_85_B9_80, 0x1_4A_75_8B, 'ESI'] : [0x1_8C_8B_9A, 0x1_C8_BD_00, 0x1_8C_8B_F3, 'EDI'];
        const rsp = stack + 0x2_00;

        stub(base + fetch, words(resistance));
        set('RSP', rsp);
        set(register, value);
        setFloat('XMM6', adjustment / 100);
        run(start, end, 50);
        const damage = read(rsp + 0x60, 4).readInt32LE();

        if (damage <= 0) {
            return { damage: 0, absorbed: 0, vitality: 0, healing: Math.abs(damage) };
        }

        const [armourStart, armourEnd] = classic ? [0x1_4A_76_56, 0x1_4A_77_FA] : [0x1_8C_8C_8C, 0x1_8C_8E_5C];
        const item = stack + 0x6_00;
        const stats = stack + 0x9_00;

        set('RBP', rsp + 0x1_00);
        set('RDI', item);
        set(classic ? 'XMM11' : 'XMM10', 0);
        write(rsp + 0x88, pointers(stats));
        write(item + 0x14, words(kind));
        write(stats + 0x1_DC, words(physical, magic));
        run(armourStart, armourEnd, 50);
        const [physicalLost, magicLost, vitality] = ['XMM6', 'XMM7', classic ? 'XMM9' : 'XMM8'].map((reg) => {
            const amount = Math.trunc(getFloat(reg));

            assert.ok(Number.isFinite(amount), `Non-finite target damage in ${reg}: ${amount}`);

            return amount === 0 ? 0 : amount;
        });

        return { damage, absorbed: physicalLost + magicLost, vitality, healing: 0 };
    }

    /**
     * Replay hit, dodge, weapon critical and spell critical stages.
     *
     * @param {number[]} values - Hit fixture in the reference order.
     * @returns {Array<number|boolean>} Thresholds, verdicts and damage.
     */
    function hit([accuracy, dodge, adjustment, critical, multiplier, bonus, roll]) {
        const rsp = stack + 0x2_00;
        const [start, end, adjustmentFetch] = classic ? [0x1_85_FF_81, 0x1_86_00_06, 0x1_85_8D_40] : [0x1_C9_03_65, 0x1_C9_03_EF, 0x1_C8_91_20];

        set('RSP', rsp);
        set('RBP', accuracy);
        set('EAX', dodge);
        stub(base + adjustmentFetch, words(adjustment));
        run(start, end, 50);
        const threshold = get('EAX');
        const address = stack + 0x6_00;
        let dodged = false;

        if (roll >= threshold) {
            const [start, yes, no, offset] = classic ? [0x1_85_A3_07, 0x1_85_A3_1D, 0x1_85_A3_26, 0xF8] : [0x1_C8_A6_1E, 0x1_C8_A6_31, 0x1_C8_A6_3E, 0x30];

            write(address + 0x20, words(0));
            write(rsp + offset, words(roll));
            set(classic ? 'RDI' : 'R14', address);
            set(classic ? 'R12' : 'R15', threshold);
            set('EAX', 1);
            stepBranch(start, yes, no, 10);
            const flag = read(address + 0x20, 4).readUInt32LE();

            assert.ok(flag === 4 || flag === 8);
            dodged = flag === 4;
        }

        const [criticalStart, yes, no] = classic ? [0x1_85_A4_8F, 0x1_85_A4_93, 0x1_85_A4_D3] : [0x1_C8_A7_FE, 0x1_C8_A8_02, 0x1_C8_A8_43];

        set('EAX', roll);
        set('EBX', critical);
        uc.run(base + criticalStart, 0, 2);
        const verdict = get('RIP') - base;

        assert.ok(verdict === yes || verdict === no);

        const [spellStart, rng, compare, spellEnd] = classic ? [0x1_85_A4_0C, 0x1_85_A4_3A, 0x1_85_A4_49, 0x1_85_A4_4E] : [0x1_C8_A7_78, 0x1_C8_A7_A6, 0x1_C8_A7_B6, 0x1_C8_A7_BB];

        setFloat('XMM0', 100);
        setFloat('XMM2', critical);
        setFloat(classic ? 'XMM6' : 'XMM7', 100);
        run(spellStart, rng, 24);
        const spell = Math.max(1, get('EBX'));

        set('EAX', roll);
        set('ECX', spell);
        run(compare, spellEnd, 2);
        const spellCritical = Boolean(get('EAX') & 0xFF);

        const [damageStart, damageEnd] = classic ? [0x1_85_A5_1C, 0x1_85_A5_31] : [0x1_C8_A8_75, 0x1_C8_A8_8A];
        const f = Math.fround;

        setFloat('XMM9', f(f(bonus / 100) + f(f(multiplier * f(0.01)) - 1)));
        write(address, words(37));
        set('RCX', address);
        run(damageStart, damageEnd, 12);

        return [threshold, verdict === yes, Math.min(100, spell), spellCritical, read(address, 4).readInt32LE(), dodged];
    }

    /**
     * Replay physical then magical armour pools for a mixed packet.
     *
     * @param {Array<number[]>} entries - Pairs of amount and engine type.
     * @param {number} physical - Physical armour.
     * @param {number} magic - Magic armour.
     * @returns {number[]} Armour lost per pool.
     */
    function pooledArmour(entries, physical, magic) {
        const rsp = stack + 0x2_08;
        const hit = stack + 0x6_00;
        const data = stack + 0x9_00;
        const stats = stack + 0xB_00;
        const sentinel = stack + 0x14_00;

        write(hit, Buffer.alloc(0x1_00));
        write(data, words(...entries.flat()));

        if (classic) {
            write(hit + 0x28, pointers(data, data + 8 * entries.length));
            write(stats + 0x1_DC, words(physical));
            set('RDI', hit);
            set('R15', stats);
            set('RBP', 0);
            run(0x1_85_A5_76, 0x1_85_A5_E6, 1_000);
        } else {
            write(hit + 0x30, Buffer.concat([pointers(data), words(0, entries.length)]));
            set('RSP', rsp);
            set('RCX', physical);
            set('RDX', hit);
            run(0x1_CB_A1_70, 0x1_CB_A2_27, 1_000);
        }

        const blocked = read(hit + 0x18, 4).readInt32LE();

        set('RSP', rsp);
        write(rsp, pointers(sentinel));
        set('RCX', magic);
        set('RDX', hit);
        run(classic ? 0x1_8D_B8_B0 : 0x1_CB_A2_30, sentinel - base, 1_000);

        return [blocked, read(hit + 0x18, 4).readInt32LE() - blocked];
    }

    /**
     * Replay a shield roll through the game's block branch.
     *
     * @param {number} blocking - Shield block percent.
     * @param {number} random - Raw RNG return.
     * @returns {boolean} Whether the packet was blocked.
     */
    function block(blocking, random) {
        const [start, yes, no, randImport] = classic ? [0x1_85_A3_3C, 0x1_85_A3_6A, 0x1_85_A3_6F, 0x1_B5_16_E0] : [0x1_C8_A6_5A, 0x1_C8_A6_89, 0x1_C8_A6_8D, 0x1_F9_69_A8];
        const target = stack + 0x6_00;
        const rand = stack + 0x17_00;

        write(base + randImport, pointers(rand));
        stub(rand, words(random));
        write(target + 0x20, words(0));
        set('RSP', stack + 0x2_00);
        set(classic ? 'RDI' : 'R14', target);
        set('EAX', blocking);
        set('EBX', blocking);
        stepBranch(start, yes, no, 32);

        return Boolean(read(target + 0x20, 1)[0] & 2);
    }

    /**
     * Replay the signed transfer amounts from Guardian Angel or Shackles.
     *
     * @param {number} amount - Signed input damage.
     * @param {number} scale - Transfer scale.
     * @param {boolean} guardian - True for a Guardian split.
     * @returns {number[]} Original and recipient results.
     */
    function transfer(amount, scale, guardian) {
        const rsp = stack + 0x2_00;
        const original = stack + 0x6_00;
        const recipient = stack + 0x7_00;
        const hit = stack + 0x9_00;

        set('RSP', rsp);

        if (!guardian) {
            const [start, end] = classic ? [0x1_8D_BA_49, 0x1_8D_BA_5A] : [0x1_A1_80_1D, 0x1_A1_80_2D];

            set('RBP', rsp - 0x18);
            write(rsp + 0x50, words(amount));
            setFloat('XMM6', scale);
            run(start, end, 12);

            return [amount, get('EAX', true)];
        }

        const [start, end] = classic ? [0x1_65_78_EC, 0x1_65_79_31] : [0x1_A7_A7_4B, 0x1_A7_A7_8F];

        set('RSI', original);
        set('RBX', hit);
        set('R13', recipient);
        set('R14', scale);
        set('RDI', 0);
        set(classic ? 'R12' : 'RBP', 1);
        setFloat('XMM6', 100);
        write(original, words(amount));
        write(hit + 4, words(amount));
        run(start, end, 40);

        return [original, recipient].map((address) => read(address, 4).readInt32LE());
    }

    /**
     * Replay direct Guardian packet forwarding and the source zeroing instruction.
     *
     * @param {number} amount - Signed input damage.
     * @param {number} flags - Packet flags.
     * @returns {number[]} Forwarded packet fields.
     */
    function directGuardian(amount, flags) {
        const [start, end, zero, resultOffset] = classic ? [0x1_4A_77_32, 0x1_4A_77_4E, 0x1_4A_77_C0, -0x40] : [0x1_8C_8D_50, 0x1_8C_8D_6C, 0x1_8C_8D_DF, -0x50];
        const rsp = stack + 0x2_00;
        const rbp = stack + 0x5_00;
        const packet = stack + 0x9_00;

        set('RSP', rsp);
        set('RBP', rbp);
        set('RDI', packet);
        write(packet, Buffer.alloc(0x30));
        write(packet + 0x14, words(6, flags, 17));
        write(rsp + 0x60, words(amount));
        run(start, end, 16);
        const moved = read(rbp + resultOffset, 16);

        uc.run(base + zero, 0, 1);
        assert.equal(read(rsp + 0x60, 4).readInt32LE(), 0);

        return [moved.readInt32LE(), moved.readUInt32LE(4), moved.readUInt32LE(8), moved.readUInt32LE(12)];
    }

    /**
     * Replay status packet construction.
     *
     * @param {number} amount - Signed input damage.
     * @param {number} kind - Engine damage kind.
     * @returns {number[]} Damage, kind and flags.
     */
    function statusPacket(amount, kind) {
        const [start, end, frameInput, output] = classic ? [0x1_65_47_20, 0x1_65_47_5A, 0x37, -0x31] : [0x1_A7_75_C0, 0x1_A7_76_03, 0x4F, -0x71];
        const rsp = stack + 0x2_00;
        const rbp = stack + 0x5_00;
        const entry = stack + 0x9_00;

        set('RSP', rsp);
        set('RBP', rbp);
        set('RBX', entry);
        write(rbp + frameInput, pointers(entry));
        write(entry, words(amount, kind));
        run(start, end, 28);
        const result = read(rbp + output, 12);

        return [result.readInt32LE(), result.readInt32LE(4), result.readUInt32LE(8)];
    }

    /**
     * Replay the direct or hit-path Shackles guard and flag update.
     *
     * @param {number} flags - Incoming packet flags.
     * @param {boolean} direct - True for the direct packet path.
     * @returns {?number} Updated flags or null when the guard stops forwarding.
     */
    function shackleFlags(flags, direct) {
        const packet = stack + 0x9_00;
        const rsp = stack + 0x2_00;
        const rbp = stack + 0x5_00;
        const offset = direct ? 0x18 : 0x20;

        write(packet + offset, words(flags));
        let guard;

        if (direct) {
            guard = classic ? 0x1_4A_7F_8E : 0x1_8C_93_A2;
            set('RDI', packet);
        } else {
            guard = classic ? 0x1_44_BF_48 : 0x1_86_78_46;
            set(classic ? 'RSI' : 'R15', packet);
        }

        uc.run(base + guard, 0, 1);

        if (!(get('EFLAGS') & 0x40)) {
            return null;
        }

        set('RSP', rsp);
        set('RBP', rbp);

        if (direct) {
            const [start, end] = classic ? [0x1_4A_80_6D, 0x1_4A_80_85] : [0x1_8C_94_5A, 0x1_8C_94_6F];

            set('RAX', classic ? packet : flags);
            run(start, end, 16);

            return get('EAX');
        }

        if (classic) {
            set('RAX', packet);
            set('RCX', 0x4_00);
            set('RDX', packet);
            set('RSI', 0);
            write(rbp - 0x39, words(flags));
            run(0x1_5F_62_51, 0x1_5F_62_6A, 16);
        } else {
            set('R14', packet);
            write(rbp - 0x50, words(flags));
            run(0x1_A1_81_62, 0x1_A1_81_7C, 16);
        }

        return read(rbp - (classic ? 0x39 : 0x50), 4).readUInt32LE();
    }

    /**
     * Map the shipped rules into the level selector's engine table.
     *
     * @param {object} rules - Edition's mined damage rules.
     * @returns {object} Level, initializer and grouped component operations.
     */
    function setupLevels(rules) {
        const [global, vitalityKeys, boostKeys, selector, power, initializer, initEnd] = classic
            ? [0x2_1A_ED_58, 0x2_14_73_70, 0x2_14_73_30, 0x1_8B_8C_40, 0xC9_E6_40, 0x1_94_7B_63, 0x1_94_7B_F3]
            : [0x2_9E_07_E8, 0x2_96_90_F8, 0x2_96_90_B8, 0x1_CF_02_E0, 0x1_07_15_26, 0x1_D6_2F_03, 0x1_D6_2F_93];
        const region = 0x90_00_00;
        const stats = region;
        const table = region + 0x4_00;
        const entries = region + 0x8_00;
        const nodes = region + 0x10_00;
        const sentinel = stack + 0x13_00;

        uc.map(region, 0x1_00_00);
        write(base + global, pointers(stats));
        write(stats + 0x2_E0, pointers(table));
        write(table, Buffer.concat([words(1, 0), pointers(entries)]));
        const [initial, linear, growth] = rules.vitality;
        const vitality = [initial, growth, linear, ...rules.ratio, ...rules.leaps.flat()];
        const [weaponRate, attribute, skill, monster] = rules.weaponLevel;
        const mapped = [...vitality.map((value, index) => [vitalityKeys + 8 * index, value]),
            [boostKeys, attribute], [boostKeys + 8, skill], [boostKeys + 16, weaponRate], [boostKeys + 0xB0, monster]];
        let previous = 0;

        for (const [index, [address, value]] of mapped.entries()) {
            const key = region + 0x90_00 + 8 * index;
            const location = nodes + 32 * index;
            const node = Buffer.alloc(20);

            pointers(previous, key).copy(node);
            node.writeFloatLE(value, 16);
            write(base + address, pointers(key));
            write(location, node);
            previous = location;
        }

        write(entries, pointers(previous));
        write(base + power, ret);
        // shortcut: rounded JS power matches UCRT on the verified level inputs, recheck when the growth rules change.
        uc.hook(base + power, () => setFloat('XMM0', Math.fround(getFloat('XMM0') ** getFloat('XMM1'))));
        const centers = new Map();
        const components = new Map();

        /**
         * Select and cache a native level-map center.
         *
         * @param {number} level - Weapon level.
         * @param {number} mode - Level-map selector.
         * @returns {number} Selected damage center.
         */
        function center(level, mode) {
            if (mode < 0) {
                // The attribute getter rejects negative selectors before dispatch.
                return 0;
            }

            const key = String([level, mode]);

            if (!centers.has(key)) {
                const rsp = stack + 0x2_08;

                write(rsp, pointers(sentinel));
                set('RSP', rsp);
                set('R8', level);
                set('EDX', mode);
                run(selector, sentinel - base, 3_000);
                centers.set(key, get('EAX'));
            }

            return centers.get(key);
        }

        /**
         * Run and cache the native weapon component initializer.
         *
         * @param {number} level - Weapon level.
         * @param {number} damage - Level-map selector.
         * @param {number} spread - Damage spread percent.
         * @returns {number[]} Raw component endpoints.
         */
        function buildComponent(level, damage, spread) {
            const key = String([level, damage, spread]);

            if (!components.has(key)) {
                const centerDamage = center(level, damage);
                const pointer = region + 0xC0_00;

                set('RSP', stack + 0x2_08);
                set('RSI', pointer);
                set('EAX', spread);
                setFloat('XMM7', centerDamage);
                run(initializer, initEnd, 128);
                const result = read(pointer + partOffset + 4, 8);

                components.set(key, [result.readInt32LE(), result.readInt32LE(4)]);
            }

            return components.get(key);
        }

        /**
         * Replay the engine's grouping and scaling of mined weapon components.
         *
         * @param {object} profile - Base component followed by its component boosts.
         * @param {number} level - Weapon level.
         * @returns {object[]} Grouped native damage components.
         */
        function grouped(profile, level) {
            const [start, getBase, end] = weaponCode;
            const rsp = stack + 0x2_08;
            const item = region + 0x40_00;
            const out = region + 0x50_00;
            const list = region + 0x60_00;
            const first = region + 0x70_00;
            const parts = [profile, ...profile.boosts];
            const names = [...new Set(parts.map(({ element }) => element))].sort((a, b) => {
                a ||= '';
                b ||= '';

                return Number(a > b) - Number(a < b);
            });

            assert.ok(names.length <= 6);
            write(item, Buffer.alloc(0x3_00));
            write(out, Buffer.alloc(0x1_00));
            write(item + itemOffset, pointers(list, list + 8 * parts.length));

            for (const [index, part] of parts.entries()) {
                const address = first + 0x2_00 * index;
                const [low, high] = buildComponent(Math.max(level, profile.minimum), part.damage, part.spread);

                write(address, Buffer.alloc(0x2_00));
                write(list + 8 * index, pointers(address));
                write(address + partOffset, words(names.indexOf(part.element) + 1, low, high, part.boost, part.percent));
            }

            stub(base + getBase, pointers(first));
            set('RSP', rsp);
            set('RCX', item);
            set('RDX', out);
            set('R8', 0);
            run(start, end, 1_600);
            const count = read(out + 0x60, 4).readUInt32LE();
            const result = read(out, 16 * count);

            return Array.from({ length: count }, (_, index) => ({
                element: names[result.readInt32LE(16 * index + 8) - 1],
                low: result.readInt32LE(16 * index),
                high: result.readInt32LE(16 * index + 4),
            }));
        }

        return { center, buildComponent, grouped };
    }

    return { packet, weapon, target, hit, pooledArmour, block, transfer, directGuardian, shackleFlags, statusPacket, setupLevels, close };
}
