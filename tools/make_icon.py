"""Generate app icons (PNG + ICO) without third-party libs."""
import os
import struct
import zlib

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "icons")
os.makedirs(OUT, exist_ok=True)


def lerp(a, b, t):
    return a + (b - a) * t


def in_triangle(px, py, a, b, c):
    def sign(p1, p2, p3):
        return (p1[0] - p3[0]) * (p2[1] - p3[1]) - (p2[0] - p3[0]) * (p1[1] - p3[1])

    d1 = sign((px, py), a, b)
    d2 = sign((px, py), b, c)
    d3 = sign((px, py), c, a)
    neg = (d1 < 0) or (d2 < 0) or (d3 < 0)
    pos = (d1 > 0) or (d2 > 0) or (d3 > 0)
    return not (neg and pos)


def sample(x, y):
    """x, y in [0,1]; returns (r, g, b, a) 0..255 or None for transparent."""
    half = 0.46
    r = 0.20
    dx = abs(x - 0.5) - (half - r)
    dy = abs(y - 0.5) - (half - r)
    qx = max(dx, 0.0)
    qy = max(dy, 0.0)
    dist = (qx * qx + qy * qy) ** 0.5 + min(max(dx, dy), 0.0) - r
    if dist >= 0:
        return None

    # 背景渐变
    t = (x + y) / 2.0
    col = (lerp(47, 86, t), lerp(107, 150, t), 255)

    # 气泡主体
    ex = (x - 0.48) / 0.27
    ey = (y - 0.44) / 0.21
    bubble = ex * ex + ey * ey <= 1.0
    tail = in_triangle(x, y, (0.31, 0.56), (0.27, 0.74), (0.45, 0.62))
    if bubble or tail:
        col = (255.0, 255.0, 255.0)
        for cxd in (0.36, 0.48, 0.60):
            ddx = x - cxd
            ddy = y - 0.44
            if ddx * ddx + ddy * ddy <= 0.035 * 0.035:
                col = (47.0, 107.0, 255.0)
                break

    return (int(col[0] + 0.5), int(col[1] + 0.5), int(col[2] + 0.5), 255)


def render_rgba(size):
    ss = 4 if size <= 64 else 3
    rows = []
    for py in range(size):
        row = bytearray()
        for px in range(size):
            ar = ag = ab = aa = 0
            for sy in range(ss):
                for sx in range(ss):
                    fx = (px + (sx + 0.5) / ss) / size
                    fy = (py + (sy + 0.5) / ss) / size
                    c = sample(fx, fy)
                    if c is not None:
                        ar += c[0]
                        ag += c[1]
                        ab += c[2]
                        aa += 255
            n = ss * ss
            if aa == 0:
                row += bytes((0, 0, 0, 0))
            else:
                covered = aa / 255.0
                row += bytes((
                    int(ar / covered + 0.5),
                    int(ag / covered + 0.5),
                    int(ab / covered + 0.5),
                    int(aa / n + 0.5),
                ))
        rows.append(bytes(row))
    return rows


def to_png(size, rows):
    raw = b"".join(b"\x00" + r for r in rows)

    def chunk(tag, data):
        c = struct.pack(">I", len(data)) + tag + data
        c += struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        return c

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(raw, 9))
        + chunk(b"IEND", b"")
    )


def to_ico_bmp(size, rows):
    # BITMAPINFOHEADER, height doubled (XOR + AND)
    hdr = struct.pack("<IiiHHIIiiII", 40, size, size * 2, 1, 32, 0, 0, 0, 0, 0, 0)
    xor = bytearray()
    for y in range(size - 1, -1, -1):
        r = rows[y]
        for x in range(size):
            rr, gg, bb, aa = r[x * 4 : x * 4 + 4]
            xor += bytes((bb, gg, rr, aa))
    and_row_bytes = ((size + 31) // 32) * 4
    and_mask = bytearray(and_row_bytes * size)
    for y in range(size):
        r = rows[size - 1 - y]
        for x in range(size):
            if r[x * 4 + 3] == 0:
                and_mask[y * and_row_bytes + x // 8] |= 0x80 >> (x % 8)
    return hdr + bytes(xor) + bytes(and_mask)


def build_ico(images):
    # images: list of (size, payload)
    header = struct.pack("<HHH", 0, 1, len(images))
    entries = b""
    offset = 6 + 16 * len(images)
    blobs = b""
    for size, payload in images:
        w = 0 if size >= 256 else size
        entries += struct.pack("<BBBBHHII", w, w, 0, 0, 1, 32, len(payload), offset)
        blobs += payload
        offset += len(payload)
    return header + entries + blobs


def main():
    for size in (16, 32, 48, 256):
        rows = render_rgba(size)
        png = to_png(size, rows)
        with open(os.path.join(OUT, "%dx%d.png" % (size, size)), "wb") as f:
            f.write(png)
        if size in (16, 32, 48, 128, 256) and size != 128:
            pass
    # 也导出 128
    rows128 = render_rgba(128)
    with open(os.path.join(OUT, "128x128.png"), "wb") as f:
        f.write(to_png(128, rows128))

    ico_images = []
    for size in (16, 32, 48, 256):
        rows = render_rgba(size)
        ico_images.append((size, to_ico_bmp(size, rows)))
    with open(os.path.join(OUT, "icon.ico"), "wb") as f:
        f.write(build_ico(ico_images))
    print("icons written to", os.path.abspath(OUT))


if __name__ == "__main__":
    main()
