#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""生成问小诺 App 图标（Android 各密度 + 1024 母版）。

设计语言对齐启动页 / FuxiMind 主 KV：
- 底：深空蓝极光（电光青 / 星云紫 / 病理粉 / 晨光金 光晕）
- 主体：FuxiMind 字标渐变圆角方块（#5CC8F2 → #7FD8F5 → #F5E2A4 → #F7CE51 → #FF8A6B）
- 字：深空蓝「诺」#04143D（加粗）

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


def linear_gradient(w, h, stops):
    """横轴多段线性渐变；stops = [(pos, '#RRGGBB'), ...]"""
    xs = np.linspace(0.0, 1.0, w, dtype=np.float32)
    img = np.zeros((h, w, 3), dtype=np.float32)
    for i in range(len(stops) - 1):
        p0, c0 = stops[i]
        p1, c1 = stops[i + 1]
        a, b = rgb(c0), rgb(c1)
        mask = (xs >= p0) & (xs <= p1)
        t = np.clip((xs[mask] - p0) / max(p1 - p0, 1e-6), 0.0, 1.0)
        img[:, mask, :] = (a[None, :] * (1.0 - t[:, None]) + b[None, :] * t[:, None])[None, :, :]
    return img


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
# ---------- 1) 深空蓝极光底 ----------
bg = np.zeros((SIZE, SIZE, 3), dtype=np.float32)
yy = np.linspace(0.0, 1.0, SIZE, dtype=np.float32)[:, None, None]
bg[:] = rgb('#031238')[None, None, :] * (1.0 - yy) + rgb('#0A2C82')[None, None, :] * yy
for args in [
    (0.04, 0.86, 0.58, 0.46, '#2FB4F5', 0.60, 2.0),   # 左下电光青
    (0.96, 0.22, 0.52, 0.50, '#8A6BEA', 0.52, 2.0),   # 右上星云紫
    (0.90, 0.72, 0.52, 0.42, '#E979C2', 0.55, 2.0),   # 右侧病理粉
    (0.58, 1.04, 0.66, 0.30, '#F7C35A', 0.50, 2.0),   # 底部晨光金
    (0.02, 0.10, 0.60, 0.40, '#010A26', 0.45, 2.0),   # 左上暗角
]:
    add_glow(bg, *args)
canvas = Image.fromarray(np.clip(bg, 0, 255).astype(np.uint8), 'RGB').convert('RGBA')

# ---------- 2) 主体渐变圆角方块（与启动页 logo 一致：84×84 / 圆角 28 ≈ 1/3） ----------
MARK = 560
RADIUS = 176
x0 = (SIZE - MARK) // 2
y0 = (SIZE - MARK) // 2

# 投影
shadow = Image.new('RGBA', (SIZE, SIZE), (0, 0, 0, 0))
sd = ImageDraw.Draw(shadow)
sd.rounded_rectangle([x0, y0 + 18, x0 + MARK, y0 + MARK + 18], radius=RADIUS, fill=(1, 8, 28, 150))
shadow = shadow.filter(ImageFilter.GaussianBlur(22))
canvas = Image.alpha_composite(canvas, shadow)

# 按钮同款渐变 + 顶部柔光 + 底部轻压暗
grad = linear_gradient(MARK, MARK, [
    (0.00, '#4FC3F0'), (0.28, '#7FD8F5'), (0.52, '#F5E2A4'), (0.76, '#F7CE51'), (1.00, '#FF8A6B'),
])
gy = np.linspace(0.0, 1.0, MARK, dtype=np.float32)[:, None, None]
sheen = np.clip((0.42 - gy) / 0.42, 0.0, 1.0) * 0.24
shade = np.clip((gy - 0.74) / 0.26, 0.0, 1.0) * 0.12
grad = grad * (1.0 - shade) + np.array([255, 255, 255], dtype=np.float32)[None, None, :] * sheen

mark_img = Image.fromarray(np.clip(grad, 0, 255).astype(np.uint8), 'RGB').convert('RGBA')
mask = Image.new('L', (MARK, MARK), 0)
ImageDraw.Draw(mask).rounded_rectangle([0, 0, MARK - 1, MARK - 1], radius=RADIUS, fill=255)
mark_img.putalpha(mask)
canvas.alpha_composite(mark_img, (x0, y0))

# ---------- 3) 「诺」字 ----------
font_path = find_cn_bold_font()
if not font_path:
    raise SystemExit('未找到中文粗体字体，无法绘制「诺」字')
glyph_font = ImageFont.truetype(font_path, 348)
probe = ImageDraw.Draw(Image.new('RGBA', (8, 8)))
bbox = probe.textbbox((0, 0), '诺', font=glyph_font)
gw, gh = bbox[2] - bbox[0], bbox[3] - bbox[1]
gx = SIZE / 2 - gw / 2 - bbox[0]
gy2 = SIZE / 2 - gh / 2 - bbox[1] + 4
draw = ImageDraw.Draw(canvas)
draw.text((gx, gy2), '诺', font=glyph_font, fill=(4, 20, 61, 255))

# ---------- 4) 输出多尺寸（LANCZOS 高清缩小） ----------
master = canvas.convert('RGB')
for size in (1024, 512, 192, 144, 96, 72):
    img = master if size == 1024 else master.resize((size, size), Image.LANCZOS)
    path = os.path.join(OUT, f'icon-{size}.png')
    img.save(path, optimize=True)
    print('OK', f'icon-{size}.png', img.size)
