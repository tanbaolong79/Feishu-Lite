# -*- coding: utf-8 -*-
"""把真实截图里的联系人列表与侧栏头像替换为虚构内容，用于 README 截图发布。"""
import os
from PIL import Image, ImageDraw, ImageFont

BASE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
SRC = os.path.join(BASE, "assets", "screenshot.png")
FONT_CN = "C:/Windows/Fonts/msyh.ttc"
FONT_CN_BOLD = "C:/Windows/Fonts/msyhbd.ttc"

SIDEBAR_BG = (70, 80, 105)
LIST_BG = (252, 252, 252)
DARK = (31, 35, 41)
GRAY = (143, 149, 158)


def f(size, bold=False):
    return ImageFont.truetype(FONT_CN_BOLD if bold else FONT_CN, size)


def main():
    im = Image.open(SRC).convert("RGB")
    d = ImageDraw.Draw(im)

    # 1) 侧栏头像：抹掉真实头像，画虚构头像
    d.ellipse([10, 40, 47, 77], fill=SIDEBAR_BG)
    d.ellipse([13, 43, 44, 74], fill="#5B8CFF")
    d.text((28.5, 58), "我", font=f(15), fill="#ffffff", anchor="mm")

    # 2) 清空会话列表列内部，重绘为虚构会话
    d.rectangle([158, 38, 603, 823], fill=LIST_BG)

    # 标题栏 "≡ 消息"
    for i in range(3):
        y = 57 + i * 5
        d.line([177, y, 186 if i != 1 else 184, y], fill=DARK, width=2)
    d.text((207, 62), "消息", font=f(15, bold=True), fill=DARK, anchor="lm")

    # 顶部小入口（虚构）
    cx = 188
    d.ellipse([cx - 17, 86, cx + 17, 120], fill="#ff6a5c")
    d.text((cx, 103), "通", font=f(15), fill="#ffffff", anchor="mm")
    d.text((cx, 130), "通知中心", font=f(11), fill=(100, 106, 115), anchor="mm")

    rows = [
        ("陈明", "收到，下午三点会议室见", "10:24", "#3370ff"),
        ("林晓", "文档我已经更新好了，你看一下", "09:51", "#00b8a9"),
        ("周雨", "明天出差，材料我今晚发你", "12月31日", "#7c6ff0"),
        ("赵晴", "方案初稿发你邮箱了", "12月31日", "#f25b6a"),
        ("产品交流群", "会议改到下午三点", "12月31日", "#4d7cff"),
        ("吴桐", "好的，我来跟进这个需求", "12月31日", "#ff9f2e"),
        ("设计评审群", "视觉稿已上传到群里", "12月31日", "#21c16c"),
        ("郑一", "测试环境今天能部署吗", "12月31日", "#f76b8a"),
        ("前端小组", "构建脚本已经修复", "12月31日", "#13b38a"),
        ("孙宁", "周报记得今天提交", "12月30日", "#ff8f3f"),
        ("项目进度群", "里程碑评审定在周五", "12月30日", "#8a5cf6"),
    ]
    y0, step = 188, 61
    for i, (name, preview, tm, color) in enumerate(rows):
        cy = y0 + i * step
        d.ellipse([173, cy - 22, 217, cy + 22], fill=color)
        d.text((195, cy), name[0], font=f(17), fill="#ffffff", anchor="mm")
        d.text((228, cy - 10), name, font=f(14), fill=DARK, anchor="lm")
        d.text((228, cy + 11), preview, font=f(12), fill=GRAY, anchor="lm")
        d.text((595, cy - 12), tm, font=f(11), fill=GRAY, anchor="rm")

    im.save(SRC)
    print("virtualized:", os.path.abspath(SRC), im.size)


if __name__ == "__main__":
    main()
