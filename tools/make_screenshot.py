# -*- coding: utf-8 -*-
"""生成 README 用的软件界面示意图（纯 Pillow，无第三方图片素材）。"""
import os
from PIL import Image, ImageDraw, ImageFont

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "assets")
os.makedirs(OUT, exist_ok=True)

W, H = 1536, 1024
ACCENT = "#3370ff"
ACCENT_BG = "#e8f1ff"
DARK = "#1f2329"
GRAY = "#8f959e"
BORDER = "#e5e6eb"
CHAT_BG = "#f5f6f7"
RED = "#ff3b30"

FONT_UI = "C:/Windows/Fonts/segoeui.ttf"
FONT_CN = "C:/Windows/Fonts/msyh.ttc"


def font(size, bold=False, cn=True):
    p = FONT_CN if cn else FONT_UI
    return ImageFont.truetype(p, size)


def rr(d, box, radius, fill=None, outline=None, width=1):
    d.rounded_rectangle(box, radius=radius, fill=fill, outline=outline, width=width)


def text(d, xy, s, f, fill, anchor="lm"):
    d.text(xy, s, font=f, fill=fill, anchor=anchor)


def main():
    img = Image.new("RGB", (W, H), CHAT_BG)
    d = ImageDraw.Draw(img)

    # 标题栏
    d.rectangle([0, 0, W, 48], fill="#ffffff")
    d.line([0, 48, W, 48], fill=BORDER)
    text(d, (20, 24), "飞书精简版", font(17), DARK)
    for i, ch in enumerate(["—", "□", "×"]):
        bx = W - 20 - (2 - i) * 32 - 16
        rr(d, [bx, 16, bx + 16, 32], 4, fill="#eef0f2")
        text(d, (bx + 8, 24), ch, font(12), "#5f6368", anchor="mm")

    # 侧栏
    d.rectangle([0, 48, 220, H], fill="#ffffff")
    d.line([220, 48, 220, H], fill=BORDER)
    # 搜索框
    rr(d, [12, 64, 208, 100], 8, fill="#f2f3f5")
    text(d, (26, 82), "搜索 (Ctrl+K)", font(14, cn=False), GRAY)
    # 导航项
    items = [("消息", True, "3"), ("通讯录", False, None), ("任务", False, None)]
    y = 122
    for label, active, badge in items:
        box = [12, y, 208, y + 44]
        if active:
            rr(d, box, 10, fill=ACCENT_BG)
        ic = [24, y + 10, 24 + 24, y + 10 + 24]
        icc = ACCENT if active else "#c9ccd1"
        rr(d, ic, 7, fill=icc)
        # 图标内简单图形
        cx = 36
        cy = y + 22
        if label == "消息":
            d.ellipse([cx - 8, cy - 6, cx + 8, cy + 6], fill="#ffffff")
            d.polygon([(cx - 2, cy + 6), (cx - 6, cy + 11), (cx + 3, cy + 6)], fill="#ffffff")
        elif label == "通讯录":
            d.ellipse([cx - 5, cy - 9, cx + 5, cy - 1], fill="#ffffff")
            rr(d, [cx - 9, cy + 2, cx + 9, cy + 11], 4, fill="#ffffff")
        else:
            d.line([cx - 6, cy, cx - 1, cy + 5], fill="#ffffff", width=3)
            d.line([cx - 1, cy + 5, cx + 7, cy - 5], fill="#ffffff", width=3)
        text(d, (62, y + 22), label, font(15), ACCENT if active else DARK)
        if badge:
            rr(d, [172, y + 10, 172 + 22, y + 10 + 22], 11, fill=RED)
            text(d, (183, y + 21), badge, font(13), "#ffffff", anchor="mm")
        y += 56

    # 会话列表
    d.rectangle([220, 48, 220 + 300, H], fill="#ffffff")
    d.line([220 + 300, 48, 220 + 300, H], fill=BORDER)
    text(d, (240, 82), "消息", font(20, bold=True), DARK)
    avatars = [("张", "#3370ff"), ("李", "#00b8a9"), ("王", "#ff9f2e"),
               ("刘", "#f25b6a"), ("陈", "#7c6ff0"), ("赵", "#21c16c")]
    rows = [
        ("张伟", "收到，下午三点会议室见"),
        ("李娜", "文档我已经更新好了"),
        ("产品交流群", "会议改到下午三点"),
        ("王强", "方案发你邮箱了"),
        ("陈静", "明天出差，改天约"),
        ("赵磊", "好，那就这么定了"),
    ]
    ry = 128
    for i, (name, preview) in enumerate(rows):
        avc = avatars[i % len(avatars)]
        d.ellipse([240, ry, 240 + 44, ry + 44], fill=avc[1])
        text(d, (262, ry + 22), avc[0], font(17), "#ffffff", anchor="mm")
        text(d, (298, ry + 7), name, font(15), DARK)
        text(d, (298, ry + 29), preview, font(12.5), GRAY)
        ry += 76

    # 聊天区头部
    d.rectangle([520, 48, W, 104], fill="#ffffff")
    d.line([520, 104, W, 104], fill=BORDER)
    text(d, (544, 76), "产品交流群", font(17, bold=True), DARK)
    text(d, (544, 98), "9 位成员", font(12), GRAY)

    # 聊天气泡
    def bubble_left(txt, y, w=320):
        h = 40
        rr(d, [544, y, 544 + w, y + h], 12, fill="#ffffff")
        text(d, (564, y + 20), txt, font(14), DARK)
        return y + h + 16

    def bubble_right(txt, y, w=300):
        h = 40
        x = W - 40 - w
        rr(d, [x, y, x + w, y + h], 12, fill=ACCENT)
        tw = d.textlength(txt, font=font(14))
        text(d, (W - 40 - w + 20, y + 20), txt, font(14), "#ffffff")
        return y + h + 16

    y = 140
    y = bubble_left("大家好，今天的进展同步一下", y)
    y = bubble_right("收到，我看一下", y, w=240)
    y = bubble_left("会议改到下午三点", y, w=260)
    y = bubble_right("好的", y, w=140)

    # 输入栏
    d.rectangle([520, H - 84, W, H], fill="#ffffff")
    d.line([520, H - 84, W, H - 84], fill=BORDER)
    rr(d, [544, H - 64, W - 140, H - 20], 10, fill="#f2f3f5")
    text(d, (568, H - 42), "发送消息...", font(14), GRAY)
    rr(d, [W - 124, H - 64, W - 40, H - 20], 10, fill=ACCENT)
    text(d, ((W - 124 + W - 40) // 2, H - 42), "发送", font(14), "#ffffff", anchor="mm")

    path = os.path.join(OUT, "screenshot.png")
    img.save(path)
    print("saved", os.path.abspath(path))


if __name__ == "__main__":
    main()
