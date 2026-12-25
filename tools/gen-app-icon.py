#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""生成问小诺 App 图标（Android 各密度 + 1024 母版）。

设计语言对齐「云白 · 靛蓝」浅色主题（2026-12-25，参考蚂蚁阿福 App）：
- 底：云白浅靛渐变 + 柔和靛蓝 / 薰衣草光晕（与 app-bg.webp 同一套柔光）
- 主体：靛蓝圆角方块（#6B6DF8 → #5456EE，与主按钮一致）
- 字：白色「诺」（加粗）

输出：xiaonuo-app/static/icons/icon-<size>.png（1024 / 512 / 192 / 144 / 96 / 72）
用法：python tools/gen-app-icon.py
"""
import os
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'static', 'icons')
os.makedirs(OUT, exist_ok=True)


def rgb(h):
    h = h.lstrip('#')
    return np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)], dtype=np.float32)


def add_glow(img, cx, cy, rx, ry, color, alpha, power=2.0):
    h, w, _ = img.shape
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    nx = (xx / max(w - 1, 1) - cx) / rx
    ny = (yy / max(h - 1, 1) - cy) / ry
    d = np.clip(1.0 - np.sqrt(nx * nx + ny * ny), 0.0, 1.0)
    a = (d ** power * alpha)[..., None]
    img[:] = img * (1.0 - a) + rgb(color)[None, None, :] * a
    return img


def vertical_gradient(w, h, top, bottom):
    yy = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None, None]
    return rgb(top)[None, None, :] * (1.0 - yy) + rgb(bottom)[None, None, :] * yy + np.zeros((h, w, 1), dtype=np.float32)


def find_cn_bold_font():
    for p in [
        'C:/Windows/Fonts/msyhbd.ttc',
        'C:/Windows/Fonts/msyhbd.ttf',
        'C:/Windows/Fonts/simhei.ttf',
        '/System/Library/Fonts/PingFang.ttc',
        '/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc',
    ]:
        if os.path.exists(p):
            return p
    return None


SIZE = 1024
# ---------- 1) 云白浅靛底 + 柔光 ----------
bg = vertical_gradient(SIZE, SIZE, '#F7F8FF', '#EEF0FF')
for args in [
    (0.06, 0.08, 0.62, 0.52, '#BFC4FF', 0.78, 2.0),   # 左上靛蓝柔光
    (0.96, 0.36, 0.60, 0.50, '#D9CEFF', 0.74, 2.0),   # 右侧薰衣草柔光
    (0.20, 0.96, 0.62, 0.46, '#C2DEFF', 0.66, 2.0),   # 左下天青柔光
    (0.56, 0.60, 0.52, 0.40, '#FFFFFF', 0.62, 1.8),   # 中部呼吸白光
]:
    add_glow(bg, *args)
rng = np.random.default_rng(20261225)
bg = bg + rng.uniform(-0.75, 0.75, bg.shape).astype(np.float32)  # 抖动打散色带
canvas = Image.fromarray(np.clip(bg, 0, 255).astype(np.uint8), 'RGB').convert('RGBA')

# ---------- 2) 靛蓝圆角方块（与启动页 logo 一致：84×84 / 圆角 26 ≈ 0.31） ----------
MARK = 560
RADIUS = 176
x0 = (SIZE - MARK) // 2
y0 = (SIZE - MARK) // 2

# 靛蓝调柔投影
shadow = Image.new('RGBA', (SIZE, SIZE), (0, 0, 0, 0))
sd = ImageDraw.Draw(shadow)
sd.rounded_rectangle([x0, y0 + 22, x0 + MARK, y0 + MARK + 22], radius=RADIUS, fill=(52, 54, 190, 95))
shadow = shadow.filter(ImageFilter.GaussianBlur(26))
canvas = Image.alpha_composite(canvas, shadow)

# 主按钮同款靛蓝渐变 + 顶部柔光 + 底部轻压暗
grad = vertical_gradient(MARK, MARK, '#6B6DF8', '#5456EE')
gy = np.linspace(0.0, 1.0, MARK, dtype=np.float32)[:, None, None]
sheen = np.clip((0.42 - gy) / 0.42, 0.0, 1.0) * 0.12
shade = np.clip((gy - 0.74) / 0.26, 0.0, 1.0) * 0.10
grad = grad * (1.0 - shade) + np.array([255, 255, 255], dtype=np.float32)[None, None, :] * sheen

mark_img = Image.fromarray(np.clip(grad, 0, 255).astype(np.uint8), 'RGB').convert('RGBA')
mask = Image.new('L', (MARK, MARK), 0)
ImageDraw.Draw(mask).rounded_rectangle([0, 0, MARK - 1, MARK - 1], radius=RADIUS, fill=255)
mark_img.putalpha(mask)
canvas.alpha_composite(mark_img, (x0, y0))

# ---------- 3) 白色「诺」字 ----------
font_path = find_cn_bold_font()
if not font_path:
    raise SystemExit('未找到中文粗体字体，无法绘制「诺」字')
glyph_font = ImageFont.truetype(font_path, 348)
probe = ImageDraw.Draw(Image.new('RGBA', (8, 8)))
bbox = probe.textbbox((0, 0), '诺', font=glyph_font)
gw, gh = bbox[2] - bbox[0], bbox[3] - bbox[1]
gx = SIZE / 2 - gw / 2 - bbox[0]
gy2 = SIZE / 2 - gh / 2 - bbox[1] + 4

# 字下浅靛投影，增加一点层次
glyph_shadow = Image.new('RGBA', (SIZE, SIZE), (0, 0, 0, 0))
ImageDraw.Draw(glyph_shadow).text((gx, gy2 + 10), '诺', font=glyph_font, fill=(40, 42, 160, 90))
glyph_shadow = glyph_shadow.filter(ImageFilter.GaussianBlur(10))
canvas = Image.alpha_composite(canvas, glyph_shadow)
ImageDraw.Draw(canvas).text((gx, gy2), '诺', font=glyph_font, fill=(255, 255, 255, 255))

# ---------- 4) 输出多尺寸（LANCZOS 高清缩小） ----------
master = canvas.convert('RGB')
for size in (1024, 512, 192, 144, 96, 72):
    img = master if size == 1024 else master.resize((size, size), Image.LANCZOS)
    path = os.path.join(OUT, f'icon-{size}.png')
    img.save(path, optimize=True)
    print('OK', f'icon-{size}.png', img.size)
