import struct, sys, os

def needed(path):
    with open(path, 'rb') as f:
        d = f.read()
    if d[:4] != b'\x7fELF' or d[4] != 2 or d[5] != 1:
        return None
    machine = struct.unpack_from('<H', d, 18)[0]
    phoff, = struct.unpack_from('<Q', d, 32)
    phentsize, phnum = struct.unpack_from('<HH', d, 54)
    loads, dyn, interp = [], None, None
    for i in range(phnum):
        o = phoff + i * phentsize
        ptype, flags, off, vaddr, paddr, filesz, memsz, align = struct.unpack_from('<IIQQQQQQ', d, o)
        if ptype == 1: loads.append((vaddr, off, filesz))
        elif ptype == 2: dyn = (off, filesz)
        elif ptype == 3: interp = d[off:off + filesz].rstrip(b'\0').decode()
    def v2o(v):
        for va, off, sz in loads:
            if va <= v < va + sz: return off + v - va
        return None
    names, strtab = [], None
    if dyn:
        entries = []
        for o in range(dyn[0], dyn[0] + dyn[1], 16):
            tag, val = struct.unpack_from('<qQ', d, o)
            if tag == 0: break
            entries.append((tag, val))
        for tag, val in entries:
            if tag == 5: strtab = v2o(val)
        for tag, val in entries:
            if tag == 1 and strtab is not None:
                e = d.index(b'\0', strtab + val)
                names.append(d[strtab + val:e].decode())
    return {'machine': {0xb7: 'aarch64', 0x3e: 'x86-64'}.get(machine, hex(machine)), 'interp': interp, 'needed': names}

musl = 0
for root in sys.argv[1:]:
    for dp, dn, fn in os.walk(root):
        for n in fn:
            p = os.path.join(dp, n)
            if os.path.islink(p): continue
            if not (n.endswith('.node') or n == 'spawn-helper' or n == 'bun' or n == 'node'): continue
            info = needed(p)
            rel = os.path.relpath(p, root)
            if info is None:
                with open(p, 'rb') as f: magic = f.read(4).hex()
                print(f'NOT-ELF  {rel} (magic {magic})')
                continue
            bad = any('musl' in x for x in info['needed']) or (info['interp'] or '').find('musl') >= 0
            musl += bad
            print(f"{'MUSL' if bad else 'glibc':8} {rel}  machine={info['machine']} interp={info['interp']} needed={','.join(info['needed'])}")
print('musl-linked files:', musl)
sys.exit(1 if musl else 0)
