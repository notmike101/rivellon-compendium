import { Buffer } from 'node:buffer';

// The ESLint resolver misses the package's exports-only x86 subpath.
// eslint-disable-next-line import/no-unresolved
import createUnicorn from '@alexaltea/unicorn-js/x86';

/**
 * Identify the 64-bit general-purpose registers used by replay.
 *
 * @param {string} register - Unicorn x86 register name without its prefix.
 * @returns {boolean} Whether to access the full register.
 */
function wide(register) {
    return register.startsWith('R') && register !== 'R15D';
}

/**
 * Open the x86-64 emulator used by the replay.
 *
 * @returns {Promise<object>} Replay's bounded guest memory and CPU operations.
 */
export async function openEmulator() {
    const uc = await createUnicorn();
    const engine = new uc.Unicorn(uc.ARCH_X86, uc.MODE_64);
    const hooks = [];
    const vector = Buffer.alloc(16);

    return {
        /**
         * Map readable, writable and executable fixture memory.
         *
         * @param {number} address - Page-aligned guest address.
         * @param {number} size - Page-aligned allocation size.
         */
        map(address, size) {
            engine.mem_map(BigInt(address), size, uc.PROT_ALL);
        },
        /**
         * Write bytes to mapped guest memory.
         *
         * @param {number} address - Guest destination.
         * @param {Buffer} bytes - Bytes to copy.
         */
        write(address, bytes) {
            engine.mem_write(BigInt(address), bytes);
        },
        /**
         * Read bytes from mapped guest memory.
         *
         * @param {number} address - Guest source.
         * @param {number} size - Byte count.
         * @returns {Buffer} Read bytes.
         */
        read(address, size) {
            return Buffer.from(engine.mem_read(BigInt(address), size));
        },
        /**
         * Read a general-purpose register or flags.
         *
         * @param {string} register - Register name.
         * @param {boolean} [signed] - Read a signed 32-bit result.
         * @returns {number} Register value. Wide reads are RIP and RSP guest addresses.
         */
        get(register, signed = false) {
            const id = uc[`X86_REG_${register}`];

            if (wide(register)) {
                return Number(engine.reg_read_i64(id));
            }

            const value = engine.reg_read_i32(id);

            return signed ? value : value >>> 0;
        },
        /**
         * Set a general-purpose register or the low word of an XMM register.
         *
         * @param {string} register - Register name.
         * @param {number} value - Integer or raw XMM word.
         */
        set(register, value) {
            const id = uc[`X86_REG_${register}`];

            if (register.startsWith('XMM')) {
                vector.writeUInt32LE(value);
                engine.reg_write(id, vector);
            } else if (wide(register)) {
                engine.reg_write_i64(id, BigInt(value));
            } else {
                engine.reg_write_i32(id, value);
            }
        },
        /**
         * Read the low float32 lane of an XMM register.
         *
         * @param {string} register - XMM register name.
         * @returns {number} Low lane as a number.
         */
        getFloat(register) {
            return Buffer.from(engine.reg_read(uc[`X86_REG_${register}`], 16)).readFloatLE();
        },
        /**
         * Write a float32 to a cleared XMM register.
         *
         * @param {string} register - XMM register name.
         * @param {number} value - Low lane as a number.
         */
        setFloat(register, value) {
            vector.writeFloatLE(value);
            engine.reg_write(uc[`X86_REG_${register}`], vector);
        },
        /**
         * Register a hook at a single guest instruction.
         *
         * @param {number} address - Hook instruction address.
         * @param {() => void} callback - Host operation to run at the instruction.
         */
        hook(address, callback) {
            hooks.push(engine.hook_add(uc.HOOK_CODE, callback, null, BigInt(address), BigInt(address)));
        },
        /**
         * Execute a guest slice with an instruction limit.
         *
         * @param {number} start - Guest entry address.
         * @param {number} end - Guest stop address, or zero for single stepping.
         * @param {number} count - Instruction limit.
         */
        run(start, end, count) {
            engine.emu_start(BigInt(start), BigInt(end), 0, count);
        },
        /**
         * Release the hooks and emulator.
         */
        close() {
            try {
                for (const hook of hooks) {
                    engine.hook_del(hook);
                }
            } finally {
                engine.close();
            }
        },
    };
}
