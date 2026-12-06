"""Replay two installed DOS2 damage packet instruction sequences offline.

Requires pefile and unicorn. Usage: py tests/check_native_damage.py INSTALL
"""
import json
import math
from ctypes import CDLL, c_float
from functools import lru_cache
from pathlib import Path
import struct
import subprocess
import sys

import pefile
from unicorn import Uc, UC_ARCH_X86, UC_MODE_64, UC_HOOK_CODE
from unicorn.x86_const import (
    UC_X86_REG_EAX, UC_X86_REG_EBX, UC_X86_REG_ECX, UC_X86_REG_EDI, UC_X86_REG_EDX, UC_X86_REG_ESI, UC_X86_REG_EFLAGS,
    UC_X86_REG_R8, UC_X86_REG_R12, UC_X86_REG_R13, UC_X86_REG_R14, UC_X86_REG_R15, UC_X86_REG_R15D, UC_X86_REG_RAX, UC_X86_REG_RBP, UC_X86_REG_RBX, UC_X86_REG_RCX,
    UC_X86_REG_RDI, UC_X86_REG_RDX, UC_X86_REG_RIP, UC_X86_REG_RSI, UC_X86_REG_RSP, UC_X86_REG_R9,
    UC_X86_REG_XMM0, UC_X86_REG_XMM1, UC_X86_REG_XMM2, UC_X86_REG_XMM6, UC_X86_REG_XMM7, UC_X86_REG_XMM8,
    UC_X86_REG_XMM9, UC_X86_REG_XMM10, UC_X86_REG_XMM11,
)

BASE = 0x140000000
STACK = 0x800000
ROOT = Path(__file__).resolve().parents[1]
POWF = CDLL("ucrtbase.dll").powf
POWF.argtypes = [c_float, c_float]
POWF.restype = c_float
BUILDS = {
    "Definitive Edition": ("DefEd/bin/EoCApp.exe", 0x1CAA63B, 0x1CAA662, 0x1CAA67B, 0x1CAA713,
                           0x1F96528, 0x1C921D0, 0x1F1DE1E, 0x1C88A76, 0x1C88A92),
    "Classic": ("Classic/EoCApp.exe", 0x18E79A8, 0x18E79CF, 0x18E79E8, 0x18E7A80,
                0x1B51360, 0x18514C0, 0x1AD67B8, 0x18588B1, 0x18588CF),
}


def uint_float(value):
    return struct.unpack("<I", struct.pack("<f", value))[0]


def replay(executable, layout, cases):
    (_, variance_start, variance_end, packet_start, packet_end, round_import,
     boost_function, ceil_function, ability_start, ability_end) = layout
    pe = pefile.PE(str(executable), fast_load=True)
    assert pe.OPTIONAL_HEADER.ImageBase == BASE
    image = pe.get_memory_mapped_image(max_virtual_address=0x10000000)
    uc = Uc(UC_ARCH_X86, UC_MODE_64)
    uc.mem_map(BASE, (pe.OPTIONAL_HEADER.SizeOfImage + 4095) & ~4095)
    uc.mem_write(BASE, image)
    uc.mem_map(STACK, 0x2000)
    callback = STACK + 0x1000
    uc.mem_write(BASE + round_import, struct.pack("<Q", callback))
    uc.mem_write(callback, b"\xc3")

    def crt_rounding(machine, address, size, context):
        value = struct.unpack("<f", struct.pack("<I", machine.reg_read(UC_X86_REG_XMM0) & 0xffffffff))[0]
        if address == callback:
            rounded = math.floor(value + 0.5) if value >= 0 else math.ceil(value - 0.5)
        else:
            rounded = math.ceil(value)
        machine.reg_write(UC_X86_REG_XMM0, uint_float(rounded))

    uc.mem_write(BASE + ceil_function, b"\xc3")
    for address in (callback, BASE + ceil_function):
        uc.hook_add(UC_HOOK_CODE, crt_rounding, begin=address, end=address)

    def apply_ability(damage, ability, rsp):
        if damage <= 0 or not ability:
            return damage
        destination = STACK + 0x500
        uc.mem_write(destination, struct.pack("<i", damage))
        uc.reg_write(UC_X86_REG_RSI, destination)
        uc.reg_write(UC_X86_REG_EBX, damage)
        uc.reg_write(UC_X86_REG_XMM2, uint_float(ability))
        uc.reg_write(UC_X86_REG_XMM7, uint_float(100))
        uc.emu_start(BASE + ability_start, BASE + ability_end, count=64)
        assert uc.reg_read(UC_X86_REG_RIP) == BASE + ability_end and uc.reg_read(UC_X86_REG_RSP) == rsp
        return struct.unpack("<i", uc.mem_read(destination, 4))[0]

    def single_roll(case, roll):
        base, multiplier, spread, attribute, extra1, extra2, boost, ability = case
        rsp = STACK + 0x200
        uc.reg_write(UC_X86_REG_RSP, rsp)
        uc.reg_write(UC_X86_REG_R12, 1)
        uc.reg_write(UC_X86_REG_R13, 1)
        uc.reg_write(UC_X86_REG_EDI, spread)
        uc.reg_write(UC_X86_REG_EBX, extra2)
        uc.reg_write(UC_X86_REG_XMM6, roll)
        uc.reg_write(UC_X86_REG_XMM8, uint_float(1))
        uc.mem_write(BASE + boost_function, b"\xb8" + struct.pack("<i", boost) + b"\xc3")
        uc.ctl_remove_cache(BASE + boost_function, BASE + boost_function + 6)
        for offset, value in ((0x30, base), (0x38, extra1), (0xf8, multiplier)):
            uc.mem_write(rsp + offset, struct.pack("<i", value))
        uc.emu_start(BASE + variance_start, BASE + variance_end, count=64)
        assert uc.reg_read(UC_X86_REG_RIP) == BASE + variance_end and uc.reg_read(UC_X86_REG_RSP) == rsp
        uc.reg_write(UC_X86_REG_XMM8, uint_float(attribute))
        uc.emu_start(BASE + packet_start, BASE + packet_end, count=128)
        assert uc.reg_read(UC_X86_REG_RIP) == BASE + packet_end and uc.reg_read(UC_X86_REG_RSP) == rsp
        damage = uc.reg_read(UC_X86_REG_R15D)
        return apply_ability(damage, ability, rsp)

    def weapon(case):
        low, high, bonus, as_percent, skill, ability = case
        classic = "Classic/" in layout[0]
        start, get_base, end = (0x18C8B90, 0x2FA460, 0x18C8E9D) if classic else (0x1CC6D00, 0x32B250, 0x1CC6FD3)
        midpoint_start, midpoint_end = (0x18BF42D, 0x18BF440) if classic else (0x1CBD5B9, 0x1CBD5D7)
        skill_start, skill_end = (0x18E402B, 0x18E4050) if classic else (0x1CA70D2, 0x1CA70F8)
        rsp, item, part, out = STACK + 0x208, STACK + 0x600, STACK + 0x900, STACK + 0xc00
        uc.mem_write(item, bytes(0x300))
        uc.mem_write(part, bytes(0x200))
        uc.mem_write(out, bytes(0x100))
        uc.mem_write(rsp + 0x380, struct.pack("<Q", part))
        begin = rsp + 0x380
        uc.mem_write(item + (0x238 if classic else 0x230), struct.pack("<QQ", begin, begin + 8))
        uc.mem_write(part + (0x1a8 if classic else 0x1b0), struct.pack("<iiiii", 1, low, high, bonus, as_percent))
        uc.mem_write(BASE + get_base, b"\x48\xb8" + struct.pack("<Q", part) + b"\xc3")
        uc.reg_write(UC_X86_REG_RSP, rsp)
        uc.reg_write(UC_X86_REG_RCX, item)
        uc.reg_write(UC_X86_REG_RDX, out)
        uc.reg_write(UC_X86_REG_R8, 0)
        uc.emu_start(BASE + start, BASE + end, count=1000)
        assert uc.reg_read(UC_X86_REG_RIP) == BASE + end
        count, = struct.unpack("<I", uc.mem_read(out + 0x60, 4))
        if not count:
            return [0, 0, 0, 0]
        assert count == 1
        native_low, native_high = struct.unpack("<ii", uc.mem_read(out, 8))
        roll_start, roll_end = (0x18BF3E7, 0x18BF3F5) if classic else (0x1CBD568, 0x1CBD575)
        width = native_high - native_low + 1
        for random, expected in ((0, native_low), (width - 1, native_high), (width, native_low)):
            uc.reg_write(UC_X86_REG_EAX, random)
            uc.reg_write(UC_X86_REG_RBP, out)
            uc.reg_write(UC_X86_REG_R14, out)
            uc.reg_write(UC_X86_REG_R15, width if classic else out)
            uc.reg_write(UC_X86_REG_R12, 0 if classic else width)
            uc.emu_start(BASE + roll_start, BASE + roll_end, count=24)
            assert uc.reg_read(UC_X86_REG_RIP) == BASE + roll_end
            assert uc.reg_read(UC_X86_REG_EDX if classic else UC_X86_REG_ECX) == expected
        uc.reg_write(UC_X86_REG_RSP, rsp)
        for register in (UC_X86_REG_RAX, UC_X86_REG_RCX, UC_X86_REG_R8):
            uc.reg_write(register, out)
        uc.emu_start(BASE + midpoint_start, BASE + midpoint_end, count=24)
        assert uc.reg_read(UC_X86_REG_RIP) == BASE + midpoint_end
        middle = uc.reg_read(UC_X86_REG_EDX) if classic else struct.unpack("<i", uc.mem_read(rsp + 0x28, 4))[0]
        middle = apply_ability(middle, ability, rsp)
        uc.reg_write(UC_X86_REG_RSP, rsp)
        uc.reg_write(UC_X86_REG_RBP, rsp + 0x100)
        uc.reg_write(UC_X86_REG_EAX, native_high)
        uc.reg_write(UC_X86_REG_ESI, native_high)
        uc.mem_write(rsp + (0x80 if classic else 0x60), struct.pack("<i", skill))
        uc.emu_start(BASE + skill_start, BASE + skill_end, count=24)
        assert uc.reg_read(UC_X86_REG_RIP) == BASE + skill_end
        return [native_low, native_high, middle, uc.reg_read(UC_X86_REG_EAX)]

    def target(value, adjustment, resistance, kind, physical, magic):
        classic = "Classic/" in layout[0]
        start, fetch, end, register = ((0x14a7532, 0x185b980, 0x14a758b, UC_X86_REG_ESI) if classic
                                        else (0x18c8b9a, 0x1c8bd00, 0x18c8bf3, UC_X86_REG_EDI))
        rsp = STACK + 0x200
        uc.mem_write(BASE + fetch, b"\xb8" + struct.pack("<i", resistance) + b"\xc3")
        uc.ctl_remove_cache(BASE + fetch, BASE + fetch + 6)
        uc.reg_write(UC_X86_REG_RSP, rsp)
        uc.reg_write(register, value)
        uc.reg_write(UC_X86_REG_XMM6, uint_float(adjustment / 100))
        uc.emu_start(BASE + start, BASE + end, count=50)
        assert uc.reg_read(UC_X86_REG_RIP) == BASE + end
        packet, = struct.unpack("<i", uc.mem_read(rsp + 0x60, 4))
        if packet <= 0:
            return dict(damage=0, absorbed=0, vitality=0, healing=-packet)
        start, end = (0x14a7656, 0x14a77fa) if classic else (0x18c8c8c, 0x18c8e5c)
        item, stats = STACK + 0x600, STACK + 0x900
        uc.reg_write(UC_X86_REG_RBP, rsp + 0x100)
        uc.reg_write(UC_X86_REG_RDI, item)
        uc.reg_write(UC_X86_REG_XMM11 if classic else UC_X86_REG_XMM10, 0)
        uc.mem_write(rsp + 0x88, struct.pack("<Q", stats))
        uc.mem_write(item + 0x14, struct.pack("<i", kind))
        uc.mem_write(stats + 0x1dc, struct.pack("<ii", physical, magic))
        uc.emu_start(BASE + start, BASE + end, count=50)
        assert uc.reg_read(UC_X86_REG_RIP) == BASE + end
        values = [int(struct.unpack("<f", struct.pack("<I", uc.reg_read(reg) & 0xffffffff))[0])
                  for reg in (UC_X86_REG_XMM6, UC_X86_REG_XMM7, UC_X86_REG_XMM9 if classic else UC_X86_REG_XMM8)]
        return dict(damage=packet, absorbed=sum(values[:2]), vitality=values[2], healing=0)

    def hit_check(case):
        accuracy, dodge, adjustment, critical, multiplier, bonus, roll = case
        classic = layout[0].startswith("Classic/")
        rsp = STACK + 0x200
        start, end, adjustment_fetch = ((0x185ff81, 0x1860006, 0x1858d40) if classic
                                        else (0x1c90365, 0x1c903ef, 0x1c89120))
        uc.reg_write(UC_X86_REG_RSP, rsp)
        uc.reg_write(UC_X86_REG_RBP, accuracy)
        uc.reg_write(UC_X86_REG_EAX, dodge & 0xffffffff)
        uc.mem_write(BASE + adjustment_fetch, b"\xb8" + struct.pack("<i", adjustment) + b"\xc3")
        uc.ctl_remove_cache(BASE + adjustment_fetch, BASE + adjustment_fetch + 6)
        uc.emu_start(BASE + start, BASE + end, count=50)
        assert uc.reg_read(UC_X86_REG_RIP) == BASE + end
        threshold = uc.reg_read(UC_X86_REG_EAX)
        dodged = False
        if roll >= threshold:
            start, yes, no, offset = ((0x185a307, 0x185a31d, 0x185a326, 0xf8) if classic
                                      else (0x1c8a61e, 0x1c8a631, 0x1c8a63e, 0x30))
            addr = STACK + 0x600
            uc.mem_write(addr + 0x20, bytes(4))
            uc.mem_write(rsp + offset, struct.pack("<i", roll))
            uc.reg_write(UC_X86_REG_RDI if classic else UC_X86_REG_R14, addr)
            uc.reg_write(UC_X86_REG_R12 if classic else UC_X86_REG_R15, threshold)
            uc.reg_write(UC_X86_REG_EAX, 1)
            for _ in range(10):
                uc.emu_start(BASE + start, 0, count=1)
                start = uc.reg_read(UC_X86_REG_RIP) - BASE
                if start in (yes, no):
                    break
            dodged, = struct.unpack("<I", uc.mem_read(addr + 0x20, 4))
            assert dodged in (4, 8)
            dodged = dodged == 4

        start, yes, no = ((0x185a48f, 0x185a493, 0x185a4d3) if classic
                          else (0x1c8a7fe, 0x1c8a802, 0x1c8a843))
        uc.reg_write(UC_X86_REG_EAX, roll)
        uc.reg_write(UC_X86_REG_EBX, critical)
        uc.emu_start(BASE + start, 0, count=2)
        verdict = uc.reg_read(UC_X86_REG_RIP) - BASE
        assert verdict in (yes, no)

        start, rng, compare, end = ((0x185a40c, 0x185a43a, 0x185a449, 0x185a44e) if classic
                                     else (0x1c8a778, 0x1c8a7a6, 0x1c8a7b6, 0x1c8a7bb))
        uc.reg_write(UC_X86_REG_XMM0, uint_float(100))
        uc.reg_write(UC_X86_REG_XMM2, uint_float(critical))
        uc.reg_write(UC_X86_REG_XMM6 if classic else UC_X86_REG_XMM7, uint_float(100))
        uc.emu_start(BASE + start, BASE + rng, count=24)
        assert uc.reg_read(UC_X86_REG_RIP) == BASE + rng
        spell = max(1, uc.reg_read(UC_X86_REG_EBX))
        uc.reg_write(UC_X86_REG_EAX, roll)
        uc.reg_write(UC_X86_REG_ECX, spell)
        uc.emu_start(BASE + compare, BASE + end, count=2)
        assert uc.reg_read(UC_X86_REG_RIP) == BASE + end
        spell_critical = bool(uc.reg_read(UC_X86_REG_EAX) & 0xff)

        start, end = (0x185a51c, 0x185a531) if classic else (0x1c8a875, 0x1c8a88a)
        addr = STACK + 0x600

        def floating(value):
            return struct.unpack("<f", struct.pack("<f", value))[0]

        delta = floating(floating(bonus / 100) + floating(floating(multiplier * floating(0.01)) - 1))
        uc.reg_write(UC_X86_REG_XMM9, uint_float(delta))
        uc.mem_write(addr, struct.pack("<i", 37))
        uc.reg_write(UC_X86_REG_RCX, addr)
        uc.emu_start(BASE + start, BASE + end, count=12)
        assert uc.reg_read(UC_X86_REG_RIP) == BASE + end
        damage, = struct.unpack("<i", uc.mem_read(addr, 4))
        return [threshold, verdict == yes, min(100, spell), spell_critical, damage, dodged]

    def pooled_armour(entries, physical, magic):
        classic = layout[0].startswith("Classic/")
        rsp, hit, data, stats = STACK + 0x208, STACK + 0x600, STACK + 0x900, STACK + 0xb00
        uc.mem_write(hit, bytes(0x100))
        uc.mem_write(data, b"".join(struct.pack("<ii", amount, kind) for amount, kind in entries))
        if classic:
            uc.mem_write(hit + 0x28, struct.pack("<QQ", data, data + 8 * len(entries)))
            uc.mem_write(stats + 0x1dc, struct.pack("<i", physical))
            uc.reg_write(UC_X86_REG_RDI, hit)
            uc.reg_write(UC_X86_REG_R15, stats)
            uc.reg_write(UC_X86_REG_RBP, 0)
            uc.emu_start(BASE + 0x185a576, BASE + 0x185a5e6, count=1000)
            assert uc.reg_read(UC_X86_REG_RIP) == BASE + 0x185a5e6
        else:
            uc.mem_write(hit + 0x30, struct.pack("<QI", data, 0) + struct.pack("<I", len(entries)))
            uc.reg_write(UC_X86_REG_RSP, rsp)
            uc.reg_write(UC_X86_REG_RCX, physical)
            uc.reg_write(UC_X86_REG_RDX, hit)
            uc.emu_start(BASE + 0x1cba170, BASE + 0x1cba227, count=1000)
            assert uc.reg_read(UC_X86_REG_RIP) == BASE + 0x1cba227
        blocked, = struct.unpack("<i", uc.mem_read(hit + 0x18, 4))
        uc.reg_write(UC_X86_REG_RSP, rsp)
        uc.mem_write(rsp, struct.pack("<Q", STACK + 0x1400))
        uc.reg_write(UC_X86_REG_RCX, magic)
        uc.reg_write(UC_X86_REG_RDX, hit)
        uc.emu_start(BASE + (0x18db8b0 if classic else 0x1cba230), STACK + 0x1400, count=1000)
        assert uc.reg_read(UC_X86_REG_RIP) == STACK + 0x1400
        total, = struct.unpack("<i", uc.mem_read(hit + 0x18, 4))
        return [blocked, total - blocked]

    def block(blocking, random):
        classic = layout[0].startswith("Classic/")
        start, yes, no, rand_import = ((0x185a33c, 0x185a36a, 0x185a36f, 0x1b516e0) if classic
                                       else (0x1c8a65a, 0x1c8a689, 0x1c8a68d, 0x1f969a8))
        target = STACK + 0x600
        rand = STACK + 0x1700
        uc.mem_write(BASE + rand_import, struct.pack("<Q", rand))
        uc.mem_write(rand, b"\xb8" + struct.pack("<i", random) + b"\xc3")
        uc.ctl_remove_cache(rand, rand + 6)
        uc.mem_write(target + 0x20, bytes(4))
        uc.reg_write(UC_X86_REG_RSP, STACK + 0x200)
        uc.reg_write(UC_X86_REG_RDI if classic else UC_X86_REG_R14, target)
        uc.reg_write(UC_X86_REG_EAX, blocking)
        uc.reg_write(UC_X86_REG_EBX, blocking)
        for _ in range(32):
            uc.emu_start(BASE + start, 0, count=1)
            start = uc.reg_read(UC_X86_REG_RIP) - BASE
            if start in (yes, no):
                break
        assert start in (yes, no)
        return bool(uc.mem_read(target + 0x20, 1)[0] & 2)

    def transfer(amount, scale, guardian):
        classic = layout[0].startswith("Classic/")
        rsp, original, recipient, hit = STACK + 0x200, STACK + 0x600, STACK + 0x700, STACK + 0x900
        uc.reg_write(UC_X86_REG_RSP, rsp)
        if not guardian:
            start, end = (0x18dba49, 0x18dba5a) if classic else (0x1a1801d, 0x1a1802d)
            uc.reg_write(UC_X86_REG_RBP, rsp - 0x18)
            uc.mem_write(rsp + 0x50, struct.pack("<i", amount))
            uc.reg_write(UC_X86_REG_XMM6, uint_float(scale))
            uc.emu_start(BASE + start, BASE + end, count=12)
            assert uc.reg_read(UC_X86_REG_RIP) == BASE + end
            routed = uc.reg_read(UC_X86_REG_EAX)
            return [amount, struct.unpack("<i", struct.pack("<I", routed))[0]]

        start, end = (0x16578ec, 0x1657931) if classic else (0x1a7a74b, 0x1a7a78f)
        uc.reg_write(UC_X86_REG_RSI, original)
        uc.reg_write(UC_X86_REG_RBX, hit)
        uc.reg_write(UC_X86_REG_R13, recipient)
        uc.reg_write(UC_X86_REG_R14, scale)
        uc.reg_write(UC_X86_REG_RDI, 0)
        uc.reg_write(UC_X86_REG_R12 if classic else UC_X86_REG_RBP, 1)
        uc.reg_write(UC_X86_REG_XMM6, uint_float(100))
        uc.mem_write(original, struct.pack("<i", amount))
        uc.mem_write(hit + 4, struct.pack("<i", amount))
        uc.emu_start(BASE + start, BASE + end, count=40)
        assert uc.reg_read(UC_X86_REG_RIP) == BASE + end
        return [struct.unpack("<i", uc.mem_read(addr, 4))[0] for addr in (original, recipient)]

    def direct_guardian(amount, flags):
        classic = layout[0].startswith("Classic/")
        start, end, zero, result_offset = ((0x14a7732, 0x14a774e, 0x14a77c0, -0x40) if classic else
                                          (0x18c8d50, 0x18c8d6c, 0x18c8ddf, -0x50))
        rsp, rbp, packet = STACK + 0x200, STACK + 0x500, STACK + 0x900
        uc.reg_write(UC_X86_REG_RSP, rsp)
        uc.reg_write(UC_X86_REG_RBP, rbp)
        uc.reg_write(UC_X86_REG_RDI, packet)
        uc.mem_write(packet, bytes(0x30))
        uc.mem_write(packet + 0x14, struct.pack("<III", 6, flags, 17))
        uc.mem_write(rsp + 0x60, struct.pack("<i", amount))
        uc.emu_start(BASE + start, BASE + end, count=16)
        assert uc.reg_read(UC_X86_REG_RIP) == BASE + end
        moved = struct.unpack("<iIII", uc.mem_read(rbp + result_offset, 16))
        uc.emu_start(BASE + zero, 0, count=1)
        assert struct.unpack("<i", uc.mem_read(rsp + 0x60, 4))[0] == 0
        return moved

    def status_packet(amount, kind):
        classic = layout[0].startswith("Classic/")
        start, end, frame_input, output = ((0x1654720, 0x165475a, 0x37, -0x31) if classic else
                                           (0x1a775c0, 0x1a77603, 0x4f, -0x71))
        rsp, rbp, entry = STACK + 0x200, STACK + 0x500, STACK + 0x900
        uc.reg_write(UC_X86_REG_RSP, rsp)
        uc.reg_write(UC_X86_REG_RBP, rbp)
        uc.reg_write(UC_X86_REG_RBX, entry)
        uc.mem_write(rbp + frame_input, struct.pack("<Q", entry))
        uc.mem_write(entry, struct.pack("<ii", amount, kind))
        uc.emu_start(BASE + start, BASE + end, count=28)
        assert uc.reg_read(UC_X86_REG_RIP) == BASE + end
        return struct.unpack("<iiI", uc.mem_read(rbp + output, 12))

    def shackle_flags(flags, direct):
        classic = layout[0].startswith("Classic/")
        packet, rsp, rbp = STACK + 0x900, STACK + 0x200, STACK + 0x500
        offset = 0x18 if direct else 0x20
        uc.mem_write(packet + offset, struct.pack("<I", flags))
        if direct:
            guard = 0x14a7f8e if classic else 0x18c93a2
            uc.reg_write(UC_X86_REG_RDI, packet)
        else:
            guard = 0x144bf48 if classic else 0x1867846
            uc.reg_write(UC_X86_REG_RSI if classic else UC_X86_REG_R15, packet)
        uc.emu_start(BASE + guard, 0, count=1)
        if not uc.reg_read(UC_X86_REG_EFLAGS) & 0x40:
            return None
        uc.reg_write(UC_X86_REG_RSP, rsp)
        uc.reg_write(UC_X86_REG_RBP, rbp)
        if direct:
            start, end = (0x14a806d, 0x14a8085) if classic else (0x18c945a, 0x18c946f)
            uc.reg_write(UC_X86_REG_RAX, packet if classic else flags)
        elif classic:
            start, end = 0x15f6251, 0x15f626a
            uc.reg_write(UC_X86_REG_RAX, packet)
            uc.reg_write(UC_X86_REG_RCX, 0x400)
            uc.reg_write(UC_X86_REG_RDX, packet)
            uc.reg_write(UC_X86_REG_RSI, 0)
            uc.mem_write(rbp - 0x39, struct.pack("<I", flags))
        else:
            start, end = 0x1a18162, 0x1a1817c
            uc.reg_write(UC_X86_REG_R14, packet)
            uc.mem_write(rbp - 0x50, struct.pack("<I", flags))
        uc.emu_start(BASE + start, BASE + end, count=16)
        assert uc.reg_read(UC_X86_REG_RIP) == BASE + end
        if direct:
            return uc.reg_read(UC_X86_REG_EAX)
        return struct.unpack("<I", uc.mem_read(rbp - (0x39 if classic else 0x50), 4))[0]

    def level_records(rules, profiles):
        classic = "Classic/" in layout[0]
        global_rva, vitality_keys, boost_keys, selector, power, initializer, init_end = (
            (0x21aed58, 0x2147370, 0x2147330, 0x18b8c40, 0xc9e640, 0x1947b63, 0x1947bf3) if classic else
            (0x29e07e8, 0x29690f8, 0x29690b8, 0x1cf02e0, 0x1071526, 0x1d62f03, 0x1d62f93)
        )
        read_size = 0x10000
        region = 0x900000
        uc.mem_map(region, read_size)
        stats, table, entries, nodes = (region + q for q in (0x000, 0x400, 0x800, 0x1000))
        sentinel = STACK + 0x1300
        uc.mem_write(BASE + global_rva, struct.pack("<Q", stats))
        uc.mem_write(stats + 0x2e0, struct.pack("<Q", table))
        uc.mem_write(table, struct.pack("<I4xQ", 1, entries))
        initial, linear, growth = rules["vitality"]
        vitality = [initial, growth, linear, *rules["ratio"], *(v for pair in rules["leaps"] for v in pair)]
        weapon_rate, attribute, skill, monster = rules["weaponLevel"]
        mapped = dict((vitality_keys + 8 * i, value) for i, value in enumerate(vitality))
        mapped.update({boost_keys: attribute, boost_keys + 8: skill, boost_keys + 16: weapon_rate, boost_keys + 0xb0: monster})
        prev = 0
        for i, (address, value) in enumerate(mapped.items()):
            key = region + 0x9000 + 8 * i
            location = nodes + 32 * i
            uc.mem_write(BASE + address, struct.pack("<Q", key))
            uc.mem_write(location, struct.pack("<QQf", prev, key, value))
            prev = location
        uc.mem_write(entries, struct.pack("<Q", prev))
        uc.mem_write(BASE + power, b"\xc3")

        def powf(machine, address, size, context):
            from unicorn.x86_const import UC_X86_REG_XMM1
            pair = [struct.unpack("<f", struct.pack("<I", machine.reg_read(reg) & 0xffffffff))[0]
                    for reg in (UC_X86_REG_XMM0, UC_X86_REG_XMM1)]
            machine.reg_write(UC_X86_REG_XMM0, uint_float(POWF(*pair)))

        uc.hook_add(UC_HOOK_CODE, powf, begin=BASE + power, end=BASE + power)

        @lru_cache(maxsize=None)
        def center(level, mode):
            if mode < 0:
                # The attribute getter rejects negative level-map selectors before dispatch.
                return 0
            rsp = STACK + 0x208
            uc.mem_write(rsp, struct.pack("<Q", sentinel))
            uc.reg_write(UC_X86_REG_RSP, rsp)
            uc.reg_write(UC_X86_REG_R8, level)
            uc.reg_write(UC_X86_REG_EDX, mode)
            uc.emu_start(BASE + selector, sentinel, count=3000)
            assert uc.reg_read(UC_X86_REG_RIP) == sentinel
            return uc.reg_read(UC_X86_REG_EAX)

        @lru_cache(maxsize=None)
        def build_component(level, damage, spread):
            initial_damage = center(level, damage)
            pointer = region + 0xc000
            uc.reg_write(UC_X86_REG_RSP, STACK + 0x208)
            uc.reg_write(UC_X86_REG_RSI, pointer)
            uc.reg_write(UC_X86_REG_EAX, spread)
            uc.reg_write(UC_X86_REG_XMM7, uint_float(initial_damage))
            uc.emu_start(BASE + initializer, BASE + init_end, count=128)
            assert uc.reg_read(UC_X86_REG_RIP) == BASE + init_end
            return struct.unpack("<ii", uc.mem_read(pointer + (0x1ac if classic else 0x1b4), 8))

        def grouped(profile, level):
            # The input is the same sequence of weapon components the game's item builder supplies.
            start, get_base, end = (0x18C8B90, 0x2FA460, 0x18C8E9D) if classic else (0x1CC6D00, 0x32B250, 0x1CC6FD3)
            rsp, item, out, pointers, first = STACK + 0x208, region + 0x4000, region + 0x5000, region + 0x6000, region + 0x7000
            parts = [profile, *profile["boosts"]]
            names = sorted(set(part["element"] for part in parts), key=lambda name: name or "")
            assert len(names) <= 6
            uc.mem_write(item, bytes(0x300))
            uc.mem_write(out, bytes(0x100))
            uc.mem_write(item + (0x238 if classic else 0x230), struct.pack("<QQ", pointers, pointers + 8 * len(parts)))
            for i, part in enumerate(parts):
                address = first + 0x200 * i
                low, high = build_component(max(level, profile["minimum"]), part["damage"], part["spread"])
                uc.mem_write(address, bytes(0x200))
                uc.mem_write(pointers + 8 * i, struct.pack("<Q", address))
                uc.mem_write(address + (0x1a8 if classic else 0x1b0), struct.pack(
                    "<iiiii", names.index(part["element"]) + 1, low, high, part["boost"], part["percent"]))
            uc.mem_write(BASE + get_base, b"\x48\xb8" + struct.pack("<Q", first) + b"\xc3")
            uc.ctl_remove_cache(BASE + get_base, BASE + get_base + 11)
            uc.reg_write(UC_X86_REG_RSP, rsp)
            uc.reg_write(UC_X86_REG_RCX, item)
            uc.reg_write(UC_X86_REG_RDX, out)
            uc.reg_write(UC_X86_REG_R8, 0)
            uc.emu_start(BASE + start, BASE + end, count=1600)
            assert uc.reg_read(UC_X86_REG_RIP) == BASE + end
            count, = struct.unpack("<I", uc.mem_read(out + 0x60, 4))
            return [{"element": names[kind - 1], "low": low, "high": high}
                    for low, high, kind, _ in struct.iter_unpack("<iiii", uc.mem_read(out, 16 * count))]

        return ([[center(level, mode) for mode in range(3)] for level in range(1, 36)],
                [[level, profile, list(build_component(level, profile["damage"], profile["spread"]))] for level, profile in profiles], grouped)

    return ([[min(values), max(values)] for case in cases
             if (values := [single_roll(case, roll) for roll in range(case[2] + 1)])],
            weapon, level_records, target, hit_check, pooled_armour, block, transfer, direct_guardian, shackle_flags, status_packet)


def main():
    node_source = """import { skillPacketRange } from './src/damage.js';
const tests = JSON.parse(process.argv[1]);
console.log(JSON.stringify(tests.map((test) => {
    const { low, high } = skillPacketRange(...test);
    return [low, high];
})));"""
    cases = [[0, 100, 10, 1, 100, 100, 0, 0], [6, 100, 10, 1, 100, 100, 0, 5],
             [57, 100, 10, 2, 100, 100, 25, 30], [57, 250, 10, 2.65, 100, 100, -15, 25],
             [200, 20, 5, 1, 100, 100, 0, 0], [388, 70, 10, 1, 100, 100, 15, 35],
             [88, 75, 0, 1.5, 125, 80, 0, 10], [16, 30, 5, 1, 100, 100, 0, 50],
             [103, 155, 15, 1.35, 110, 125, 20, 30], [124, 67, 20, 1.15, 80, 95, -25, -20]]
    expected = json.loads(subprocess.check_output(
        ["node", "--input-type=module", "-e", node_source, json.dumps(cases)], cwd=ROOT, text=True))
    items = json.loads((ROOT / "public/data/items.json").read_text(encoding="utf-8"))
    attacks = json.loads((ROOT / "public/data/attacks.json").read_text(encoding="utf-8"))
    for edition, layout in BUILDS.items():
        actual, run_weapon, run_levels, run_target, run_hit, run_pools, run_block, run_transfer, run_guardian, run_flags, run_status = replay(
            Path(sys.argv[1]) / layout[0], layout, cases)
        assert actual == expected, (edition, actual, expected)
        print(f"{edition}: {len(cases)} ranges agree with the installed damage packet instructions.")
        target_cases = [(value, adjustment, resistance, kind, physical, magic)
                        for value in (1, 37, 108)
                        for adjustment in (-33, 0, 10)
                        for resistance in (-25, 0, 33, 100, 125)
                        for kind in (1, 2, 3, 4, 6, 7, 8, 9, 10)
                        for physical, magic in ((0, 0), (25, 70), (200, 200))]
        target_source = """import { targetDamage } from './src/damage.js';
import { readFileSync } from 'node:fs';
const cases = JSON.parse(readFileSync(0, 'utf8'));
console.log(JSON.stringify(cases.map(([value, adjustment, resistance, kind, physical, magic]) =>
    targetDamage(value, adjustment, resistance, [1, 3].includes(kind) ? physical : kind === 4 || kind >= 6 ? magic : 0,
        kind === 3 || kind === 4))));"""
        target_expected = json.loads(subprocess.check_output(["node", "--input-type=module", "-e", target_source],
                                     input=json.dumps(target_cases), cwd=ROOT, text=True))
        for case, expected_target in zip(target_cases, target_expected):
            assert (actual_target := run_target(*case)) == expected_target, (edition, case, actual_target, expected_target)
        print(f"{edition}: {len(target_cases)} target adjustment, resistance, armour and healing cases agree with the native damage resolver.")
        hit_cases = [(accuracy, dodge, adjustment, critical, multiplier, bonus, roll)
                     for accuracy, dodge, adjustment in ((95, 10, 0), (120, -10, -15), (0, 100, 15), (95, 110, 0), (83, 33, 4))
                     for critical in (0, 1, 10, 33, 100) for multiplier, bonus in ((150, 0), (185, 20), (160, -10))
                     for roll in (0, 1, 9, 10, 32, 33, 85, 86, 99)]
        pool_cases = [(entries, physical, magic)
                      for entries in ([(25, 1), (30, 3), (28, 4), (25, 6), (10, 8), (9, 2)],
                                      [(9, 2), (85, 4), (14, 1), (5, 3), (12, 6), (13, 10)],
                                      [(15, 1), (19, 1), (22, 6), (30, 7), (20, 4)])
                      for physical in (0, 30, 40, 100) for magic in (0, 30, 40, 100)]
        combat_source = """import { damageTypes, hitChance, hitComponent, mixedTargetDamage, spellCriticalChance } from './src/hit.js';
import { readFileSync } from 'node:fs';
const [hits, pools] = JSON.parse(readFileSync(0, 'utf8'));
console.log(JSON.stringify([
    hits.map(([accuracy, dodge, adjustment, critical, multiplier, bonus, roll]) => {
        const spell = spellCriticalChance(critical, 100);
        const hit = hitChance(accuracy, dodge, adjustment);
        return [hit, roll < critical, spell, roll < spell, hitComponent(37, multiplier, bonus), roll >= hit && roll < hit + 10];
    }),
    pools.map(([entries, physical, magic]) => {
        const { physicalLost, magicLost } = mixedTargetDamage(entries.map(([amount, kind]) =>
            ({ amount, type: damageTypes[kind - (kind >= 6 ? 2 : 1)], resistance: 0 })), physical, magic, 0);
        return [physicalLost, magicLost];
    }),
]));"""
        expected_hits, expected_pools = json.loads(subprocess.check_output(["node", "--input-type=module", "-e", combat_source],
                                                  input=json.dumps([hit_cases, pool_cases]), cwd=ROOT, text=True))
        for case, expected_hit in zip(hit_cases, expected_hits):
            assert (actual_hit := run_hit(case)) == expected_hit, (edition, case, actual_hit, expected_hit)
        for case, expected_pool in zip(pool_cases, expected_pools):
            assert (actual_pool := run_pools(*case)) == expected_pool, (edition, case, actual_pool, expected_pool)
        print(f"{edition}: {len(hit_cases)} hit and critical cases and {len(pool_cases)} mixed armour cases agree with the executable.")
        block_cases = [(blocking, raw) for blocking in (0, 1, 5, 20, 99, 100) for raw in range(200)]
        transfer_cases = [(amount, scale, guardian) for amount in (-111, -5, -1, 0, 1, 5, 33, 74, 111)
                          for guardian in (True, False) for scale in ((1, 25, 50, 75) if guardian else (0.5, 1, 1.5))]
        sequence = [(59, 0, 21, 90), (61, 0, 20, 0), (70, 95, 21, 0), (45, 0, 99, 9), (51, 0, 99, 10)]
        sequence_source = """import { blockChance } from './src/hit.js';
import { redirectedAmount, resolveStrikes } from './src/strikes.js';
import { readFileSync } from 'node:fs';
const [blocks, redirects, sequence] = JSON.parse(readFileSync(0, 'utf8'));
const results = resolveStrikes([{type:'Physical', low:1, high:100, resistance:0}],
    sequence.map(([amount, hit, block, critical]) => ({amounts:[amount], hit, block, critical})),
    {hit:95, block:blockChance(20), chance:10, multiplier:150, bonus:0},
    {physical:75, magic:0, incoming:0}, 'low');
console.log(JSON.stringify([
    blocks.map(([blocking, raw]) => raw % 100 < blockChance(blocking)),
    redirects.map(([amount, scale, guardian]) => {
        const moved = redirectedAmount(amount, scale, guardian);
        return [guardian ? amount - moved : amount, moved];
    }),
    results.map(({outcome, vitality, physical}) => [outcome, vitality, physical]),
]));"""
        blocks, redirects, strikes = json.loads(subprocess.check_output(["node", "--input-type=module", "-e", sequence_source],
                                    input=json.dumps([block_cases, transfer_cases, sequence]), cwd=ROOT, text=True))
        for case, expected_block in zip(block_cases, blocks):
            assert run_block(*case) == expected_block, (edition, case)
        for case, expected_transfer in zip(transfer_cases, redirects):
            assert (result := run_transfer(*case)) == expected_transfer, (edition, case, result, expected_transfer)
        armour = 75
        for (amount, hit, block_roll, critical), result in zip(sequence, strikes):
            outcome = "Hit"
            if hit >= 95:
                outcome = "Miss"
            elif run_block(20, block_roll):
                outcome = "Blocked"
            elif run_hit((95, 0, 0, 10, 150, 0, critical))[1]:
                outcome = "Critical hit"
                amount += amount // 2
            if outcome in ("Miss", "Blocked"):
                amount = 0
            lost, _ = run_pools([(amount, 1)], armour, 0)
            armour -= lost
            assert result == [outcome, amount - lost, armour], (edition, result)
        print(f"{edition}: {len(block_cases)} shield rolls, {len(transfer_cases)} transfer slices and a five-strike sequence agree with native stages.")
        for direct in (False, True):
            flags = 0x40000 if direct else 1
            flags = run_flags(flags, direct)
            assert flags == ((0x40000 if direct else 1) | 0x400)
            flags = run_flags(flags, direct)
            assert flags & 0xc00 == 0xc00 and run_flags(flags, direct) is None
        for value in (-27, 0, 1, 37, 111, 203):
            assert run_guardian(value, 0x40000) == (value, 6, 0x40000, 17)
            assert run_status(value, 6) == (value, 6, 0x40000)
        routing_source = """import { routeDamage, resolveStrikes } from './src/strikes.js';
const targets = [0,1,2].map((index) => ({physical:0, magic:0, incoming:0, resistances:[index * 25]}));
const packet = [{type:'Fire', amount:111, resistance:0, slot:0}];
targets[0].redirect = {kind:'guardian', to:1, scale:50};
targets[1].redirect = {kind:'shackles', to:2, scale:1};
targets[2].redirect = {kind:'shackles', to:0, scale:1};
const normal = routeDamage(packet,0,targets,false);
const direct = routeDamage(packet,0,targets,true);
targets[0].resistances = [125];
const healing = routeDamage(packet,0,targets,true);
const strikes = resolveStrikes([{type:'Physical', low:1, high:100, resistance:0}],
    [{target:0, amounts:[50]}, {target:1, amounts:[35], hit:76}, {target:1, amounts:[50], hit:75, block:20},
     {target:1, amounts:[42], hit:75, block:21, critical:9}, {target:0, amounts:[55]}],
    {hit:95, accuracy:95, adjustment:0, weapon:true, block:0, chance:10, multiplier:150, bonus:0},
    {physical:75, magic:0, incoming:0, others:[{physical:35, magic:0, incoming:0, dodge:20, blocking:20, resistances:[0]}]}, 'low');
console.log(JSON.stringify([normal.events.map(({index, vitality}) => [index, vitality]),
    direct.events.map(({index,vitality}) => [index,vitality]), healing.events.map(({index,healing}) => [index,healing]),
    strikes.map(({index,outcome,vitality,physical}) => [index,outcome,vitality,physical])]));"""
        normal, direct, healing, switched = json.loads(subprocess.check_output(
            ["node", "--input-type=module", "-e", routing_source], cwd=ROOT, text=True))
        retained, moved = run_transfer(111, 50, True)
        _, copied = run_transfer(moved, 1, False)
        _, returned = run_transfer(copied, 1, False)
        last_remain, last_moved = run_transfer(returned, 50, True)
        assert normal == [[1, moved], [2, copied], [1, last_moved], [0, last_remain], [0, retained]], (edition, normal)
        forwarded, *_ = run_guardian(111, 0x40000)
        first_copy = run_target(forwarded, 0, 25, 6, 0, 0)["vitality"]
        second_copy = run_target(first_copy, 0, 50, 6, 0, 0)["vitality"]
        final = run_target(second_copy, 0, 25, 6, 0, 0)["vitality"]
        assert direct == [[1, first_copy], [2, second_copy], [1, final], [0, 0], [0, 0]], (edition, direct)
        amplified_healing = run_target(forwarded, 0, 125, 6, 0, 0)["healing"]
        forwarded_healing, *_ = run_guardian(-amplified_healing, 0x40000)
        assert healing == [[1, run_target(forwarded_healing, 0, 25, 6, 0, 0)["healing"]], [0, 0]], (edition, healing)
        assert run_hit((95, 20, 0, 10, 150, 0, 9))[0] == 76 and run_block(20, 20) and not run_block(20, 21)
        assert run_pools([(63, 1)], 35, 0)[0] == 35 and run_pools([(55, 1)], 25, 0)[0] == 25
        assert switched == [[0, "Hit", 0, 25], [1, "Miss", 0, 35], [1, "Blocked", 0, 35],
                            [1, "Critical hit", 28, 0], [0, "Hit", 30, 0]], (edition, switched)
        print(f"{edition}: replayed both Shackles guards, status packet creation, signed Guardian forwarding, and chained and switched-target fixtures.")
        weapon_cases = [[1, 1, 0, 0, 100, 0], [80, 100, 0, 0, 70, 0], [71, 108, 17, 0, 125, 15],
                        [57, 62, 0, 30, 100, 30], [80, 104, 20, 9, 100, 25], [13, 14, -25, 0, 110, 0],
                        [33, 37, 0, 67, 130, 0], [18, 23, 50, 35, 150, 50]]
        weapon_source = """import { weaponComponentRange, recurringWeaponTick, weaponSkillEndpoint } from './src/damage.js';
console.log(JSON.stringify(JSON.parse(process.argv[1]).map(([low, high, boost, percent, skill, ability]) => {
    const range = weaponComponentRange(low, high, boost, percent);
    return [range.low, range.high, recurringWeaponTick(range, ability), weaponSkillEndpoint(range.high, skill)];
})));"""
        weapon_expected = json.loads(subprocess.check_output(
            ["node", "--input-type=module", "-e", weapon_source, json.dumps(weapon_cases)], cwd=ROOT, text=True))
        weapon_actual = [run_weapon(case) for case in weapon_cases]
        assert weapon_actual == weapon_expected, (edition, weapon_actual, weapon_expected)
        print(f"{edition}: {len(weapon_cases)} weapon ranges, recurring midpoints, and skill endpoints agree with the executable.")
        rules = json.loads((ROOT / "public/data/damage.json").read_text(encoding="utf-8"))[edition]
        profiles = [(lv, {"damage": mode, "spread": spread}) for lv in (1, 3, 8, 9, 13, 16, 18, 20, 35)
                    for mode, spread in ((0, 10), (1, 5), (2, 15))]
        centers, records, grouped = run_levels(rules, profiles)
        weapon_profiles = [
            (1, dict(damage=0, spread=10, percent=67, boost=0, minimum=1, element="Physical", boosts=[])),
            (13, dict(damage=1, spread=5, percent=30, boost=0, minimum=1, element="Fire", boosts=[])),
            (9, dict(damage=2, spread=5, percent=100, boost=0, minimum=1, element="Fire",
                     boosts=[dict(damage=-1, spread=0, percent=30, boost=0, element="Fire")])),
            (20, dict(damage=0, spread=15, percent=105, boost=20, minimum=13, element="Physical",
                      boosts=[dict(damage=-1, spread=0, percent=9, boost=0, element="Air")])),
        ]
        unique = {}
        skills = attacks[edition]["skills"] + [move for summon in attacks[edition]["summons"].values() for move in summon["attacks"]]
        for row in [*items[edition].values(), *skills, *(e for skill in skills for e in skill.get("secondary", []))]:
            if row.get("weaponProfile"):
                unique[json.dumps(row["weaponProfile"], sort_keys=True)] = row["weaponProfile"]
        for profile in unique.values():
            weapon_profiles.extend((level, profile) for level in range(1, 36))
        base_rolls = [roll for roll in rules["weaponRolls"] if roll["boost"]]
        type_rolls = [roll for roll in rules["weaponRolls"] if roll["percent"]]
        rolled = [(level, dict(damage=0, spread=10, percent=100, boost=0, minimum=1, element="Physical",
                               boosts=[base, bonus]))
                  for level in (1, 13, 20, 35) for base in base_rolls for bonus in type_rolls]
        grouped_results = [[level, profile, grouped(profile, level)] for level, profile in weapon_profiles]
        grouped_results.extend([level, profile, grouped(profile, level)] for level, profile in rolled)
        level_source = """import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { weaponLevelCenter, weaponLevelComponents, weaponComponentRange } from './src/damage.js';
const [rules, native, records, grouped] = JSON.parse(readFileSync(0, 'utf8'));
for (const [i, numbers] of native.entries()) {
    assert.deepEqual([0, 1, 2].map((mode) => weaponLevelCenter(i + 1, mode, rules)), numbers, `level ${i + 1}`);
}
for (const [level, profile, [low, high]] of records) {
    const element = 'Physical';
    for (const [boost, percent] of [[0, 67], [20, 100], [0, 30]]) {
        const { low: minimum, high: maximum } = weaponComponentRange(low, high, boost, percent);
        assert.deepEqual(weaponLevelComponents({ ...profile, boost, percent, minimum: 1, element, boosts: [] }, level, rules),
            [{ element, low: minimum, high: maximum }]);
    }
}
for (const [level, profile, expected] of grouped) {
    assert.deepEqual(weaponLevelComponents(profile, level, rules).sort((a,b) => (a.element || '').localeCompare(b.element || '')),
        expected, `level ${level} ${JSON.stringify(profile)}`);
}
"""
        subprocess.run(["node", "--input-type=module", "-e", level_source], input=json.dumps([rules, centers, records, grouped_results]),
                       cwd=ROOT, text=True, check=True)
        print(f"{edition}: verified all three level-map branches at levels 1–35, {len(records)} weapon initializers, and "
              f"{len(weapon_profiles)} grouped component cases covering {len(unique)} distinct mined stat profiles, "
              f"plus {len(rolled)} combinations of mined item rolls.")


if __name__ == "__main__":
    main()
