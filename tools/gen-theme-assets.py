#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""生成问小诺 App 的 FuxiMind 极光渐变主题素材。

素材来源：
- FuxiMind 字标渐变：#5CC8F2 湖蓝 → #A79BEC 星云紫 → #F7CE51 晨光金 → #F59B45 → #FF7A6B 珊瑚
- 12.05《最终版主KV》：深空蓝 #061B52 / #0E2868 底，青、紫、品红、金色极光

输出：xiaonuo-app/static/theme/*.png
用法：python tools/gen-theme-assets.py
"""
import os
import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'static', 'theme')
os.makedirs(OUT, exist_ok=True)


def rgb(h):
    h = h.lstrip('#')
    return np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)], dtype=np.float32)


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


def add_glow(img, cx, cy, rx, ry, color, alpha, power=2.0):
    h, w, _ = img.shape
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    nx = (xx / max(w - 1, 1) - cx) / rx
    ny = (yy / max(h - 1, 1) - cy) / ry
    d = np.clip(1.0 - np.sqrt(nx * nx + ny * ny), 0.0, 1.0)
    a = (d ** power * alpha)[..., None]
    img[:] = img * (1.0 - a) + rgb(color)[None, None, :] * a
    return img


def save(img, name):
    arr = np.clip(img, 0, 255).astype(np.uint8)
    path = os.path.join(OUT, name)
    Image.fromarray(arr, 'RGB').save(path, optimize=True)
    print('OK', name, arr.shape[1], 'x', arr.shape[0])


# 1) FuxiMind 字标渐变条（用于规则线 / 卡片顶边）
spectrum = linear_gradient(720, 24, [
    (0.00, '#5CC8F2'), (0.16, '#7FB6F0'), (0.32, '#A79BEC'), (0.48, '#E9A6D2'),
    (0.62, '#F6D9A2'), (0.74, '#F7CE51'), (0.88, '#F59B45'), (1.00, '#FF7A6B'),
])
save(spectrum, 'spectrum.png')

# 2) 主按钮渐变（高明度极光色带，保证深蓝字 #04143D 对比度 ≥ 6.4）
btn = linear_gradient(720, 120, [
    (0.00, '#4FC3F0'), (0.30, '#7FD8F5'), (0.55, '#F5E2A4'), (0.78, '#F7CE51'), (1.00, '#FF8A6B'),
])
# 顶部柔光 + 底部轻微压暗，做出玻璃质感
yy = np.linspace(0.0, 1.0, btn.shape[0], dtype=np.float32)[:, None, None]
sheen = np.clip((0.45 - yy) / 0.45, 0.0, 1.0) * 0.22
shade = np.clip((yy - 0.72) / 0.28, 0.0, 1.0) * 0.10
btn = btn * (1.0 - shade) + np.array([255, 255, 255], dtype=np.float32)[None, None, :] * sheen
save(btn, 'btn-gradient.png')

# 3) 品牌卡极光底图（登录游客卡 / 复诊首屏引导卡 / 诊室完成卡）
card = np.zeros((800, 1080, 3), dtype=np.float32)
top, bottom = rgb('#081F5A'), rgb('#0F2E78')
yy = np.linspace(0.0, 1.0, card.shape[0], dtype=np.float32)[:, None, None]
card[:] = top[None, None, :] * (1.0 - yy) + bottom[None, None, :] * yy

# 左上保持深蓝（白字安全区），光晕集中右下与边缘
for args in [
    (0.06, 1.02, 0.55, 0.55, '#4FC3F0', 0.38, 2.2),   # 左下电光青
    (0.88, 0.02, 0.52, 0.46, '#8B7CE8', 0.34, 2.2),   # 右上星云紫
    (1.04, 0.50, 0.50, 0.55, '#F08BC0', 0.30, 2.2),   # 右侧病理粉
    (0.64, 1.10, 0.56, 0.48, '#F7CE51', 0.34, 2.2),   # 底部晨光金
    (0.99, 1.00, 0.42, 0.42, '#FF7A6B', 0.26, 2.2),   # 右下珊瑚日出
]:
    add_glow(card, *args)
save(card, 'aurora-card.png')

# 4) 发现页 / 欢迎区横版极光横幅（3:1 构图，无文字；含光束与星点细节，避免糊成纯色块）
def add_beam(img, x0, y0, x1, y1, width, color, alpha):
    """两像素端到端渐隐的斜向光束（归一化坐标 0~1）"""
    h, w, _ = img.shape
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    xx = xx / max(w - 1, 1)
    yy = yy / max(h - 1, 1)
    dx, dy = x1 - x0, y1 - y0
    l2 = max(dx * dx + dy * dy, 1e-6)
    t = np.clip(((xx - x0) * dx + (yy - y0) * dy) / l2, 0.0, 1.0)
    px, py = x0 + t * dx, y0 + t * dy
    d2 = (xx - px) ** 2 + (yy - py) ** 2
    fade = np.clip(np.minimum(t, 1.0 - t) / 0.28, 0.0, 1.0)
    a = (np.exp(-d2 / (2.0 * width * width)) * alpha * fade)[..., None]
    img[:] = img * (1.0 - a) + rgb(color)[None, None, :] * a


def add_dot(img, cx, cy, radius, color, alpha):
    """归一化坐标的星点"""
    h, w, _ = img.shape
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    nx = xx / max(w - 1, 1)
    ny = yy / max(h - 1, 1)
    d2 = (nx - cx) ** 2 + (ny - cy) ** 2
    a = (np.exp(-d2 / (2.0 * radius * radius)) * alpha)[..., None]
    img[:] = img * (1.0 - a) + rgb(color)[None, None, :] * a


banner = np.zeros((360, 1080, 3), dtype=np.float32)
banner[:] = rgb('#081C50')[None, None, :]
for args in [
    (0.04, 0.62, 0.42, 1.05, '#4FC3F0', 0.52, 2.0),
    (0.24, 0.02, 0.36, 0.85, '#6C82F0', 0.36, 2.0),
    (0.52, -0.08, 0.34, 0.80, '#A79BEC', 0.38, 2.0),
    (0.80, 0.10, 0.36, 0.95, '#F08BC0', 0.44, 2.0),
    (0.66, 0.96, 0.40, 0.85, '#F7CE51', 0.42, 2.0),
    (0.95, 1.02, 0.34, 0.78, '#FF7A6B', 0.34, 2.0),
    (0.00, 0.05, 0.36, 0.30, '#010A26', 0.40, 2.0),  # 左上暗角，压住左侧文字对比度
]:
    add_glow(banner, *args)
# 斜向光束：电光青 / 星云紫 / 晨光金，给横幅明确的线条结构
for args in [
    (0.02, 0.96, 0.44, 0.02, 0.028, '#9BE4FF', 0.55),
    (0.30, 1.04, 0.78, 0.06, 0.024, '#C9B8FF', 0.42),
    (0.62, 1.02, 1.02, 0.20, 0.022, '#FFE59B', 0.40),
]:
    add_beam(banner, *args)
# 星点（固定随机种子，可重复生成）
rng = np.random.default_rng(20261205)
for _ in range(110):
    sx = float(rng.uniform(0.0, 1.0))
    sy = float(rng.uniform(0.0, 1.0))
    sr = float(rng.uniform(0.0013, 0.0032))
    sb = float(rng.uniform(0.30, 0.95))
    sc = ['#FFFFFF', '#BFE9FF', '#FFE9A8', '#FFD1EC'][int(rng.integers(0, 4))]
    add_dot(banner, sx, sy, sr, sc, sb)
save(banner, 'aurora-banner.png')

# 5) 启动页全屏极光（对应最终版主 KV：上方夜空、下方日出与星云）
page = np.zeros((1920, 1080, 3), dtype=np.float32)
y = np.linspace(0.0, 1.0, 1920, dtype=np.float32)[:, None, None]
page[:] = rgb('#04143D')[None, None, :] * (1.0 - y) + rgb('#071E58')[None, None, :] * y

for args in [
    (0.04, 0.74, 0.62, 0.30, '#4FC3F0', 0.46, 2.1),   # 左中电光青
    (0.94, 0.55, 0.55, 0.26, '#F08BC0', 0.40, 2.1),   # 右中病理粉
    (0.86, 0.32, 0.48, 0.22, '#8B7CE8', 0.34, 2.1),   # 右上星云紫
    (0.54, 0.93, 0.65, 0.20, '#F7CE51', 0.40, 2.1),   # 下方晨光金
    (0.86, 0.95, 0.48, 0.17, '#FF7A6B', 0.32, 2.1),   # 右下珊瑚
    (0.28, 0.90, 0.42, 0.15, '#7FE3C0', 0.22, 2.1),   # 左下薄荷青
]:
    add_glow(page, *args)
save(page, 'aurora-page.png')

# 6) APP 页面通用背景（竖版 1080x2400，参考最终版主 KV 的深空蓝 → 钴蓝 → 品红/粉 → 日出金/橙渐变）
#    顶部与左上保持深蓝保证标题/正文对比度，右下与底部承接 KV 的星云粉与日出暖光，左下为电光青波光。
app_bg = np.zeros((2400, 1080, 3), dtype=np.float32)
stops = [
    (0.00, '#031233'), (0.14, '#051c52'), (0.32, '#0a2c80'), (0.52, '#0e3a9e'),
    (0.72, '#13409f'), (0.88, '#213c8c'), (1.00, '#2c3070'),
]
yy = np.linspace(0.0, 1.0, 2400, dtype=np.float32)
for i in range(len(stops) - 1):
    p0, c0 = stops[i]
    p1, c1 = stops[i + 1]
    mask = (yy >= p0) & (yy <= p1)
    t = np.clip((yy[mask] - p0) / max(p1 - p0, 1e-6), 0.0, 1.0)
    app_bg[mask, :, :] = (rgb(c0)[None, :] * (1.0 - t[:, None]) + rgb(c1)[None, :] * t[:, None])[:, None, :]

for args in [
    (0.96, 0.08, 0.62, 0.26, '#1a4fc4', 0.46, 2.0),   # 右上钴蓝光带（KV 右上亮蓝）
    (-0.04, 0.52, 0.72, 0.34, '#1e6ad8', 0.36, 2.0),  # 左中钴蓝
    (1.04, 0.44, 0.52, 0.22, '#7a64d8', 0.52, 2.0),   # 右侧星云紫
    (1.04, 0.66, 0.60, 0.21, '#e677c4', 0.68, 2.0),   # 右侧病理粉（KV 右侧品红云）
    (0.88, 0.87, 0.56, 0.17, '#f58a70', 0.52, 2.0),   # 右下珊瑚
    (0.78, 0.97, 0.46, 0.12, '#f7c35a', 0.64, 2.0),   # 右下日出金（KV 地平线暖光）
    (0.04, 0.80, 0.58, 0.19, '#3aa9f2', 0.44, 2.0),   # 左下电光青波浪
    (0.14, 0.96, 0.34, 0.09, '#7fe3ff', 0.28, 2.0),   # 左下次级高光
    (0.55, 1.03, 1.05, 0.08, '#ffb45e', 0.22, 2.0),   # 底部地平线暖色带
    (0.00, 0.00, 0.78, 0.30, '#010b22', 0.42, 2.0),   # 左上深空暗角（保证文字对比度）
]:
    add_glow(app_bg, *args)
save(app_bg, 'app-bg.png')

# 7) FuxiMind 字标（透明底，字标渐变色，接近主 KV 的圆润字标）——页面软广元素
from PIL import ImageDraw, ImageFont


def _find_brand_font():
    for p in [
        'C:/Windows/Fonts/segoeuib.ttf',
        'C:/Windows/Fonts/seguisb.ttf',
        '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
        '/System/Library/Fonts/Supplemental/Arial Bold.ttf',
    ]:
        if os.path.exists(p):
            return p
    return None


def save_rgba(rgba, name):
    path = os.path.join(OUT, name)
    Image.fromarray(rgba, 'RGBA').save(path, optimize=True)
    print('OK', name, rgba.shape[1], 'x', rgba.shape[0])


brand_font_path = _find_brand_font()
if brand_font_path:
    font = ImageFont.truetype(brand_font_path, 168)
    text = 'FuxiMind'
    spacing = 4
    total_w = int(sum(font.getlength(ch) for ch in text) + spacing * (len(text) - 1)) + 16
    ascent, descent = font.getmetrics()
    total_h = ascent + descent + 16
    mask = Image.new('L', (total_w, total_h), 0)
    draw = ImageDraw.Draw(mask)
    x = 8
    for ch in text:
        draw.text((x, 8), ch, font=font, fill=255)
        x += font.getlength(ch) + spacing
    bbox = mask.getbbox()
    mask = mask.crop(bbox)
    mw, mh = mask.size
    grad = linear_gradient(mw, mh, [
        (0.00, '#5CC8F2'), (0.22, '#7FB6F0'), (0.44, '#A79BEC'),
        (0.62, '#F7CE51'), (0.80, '#F59B45'), (1.00, '#FF7A6B'),
    ])
    rgba = np.zeros((mh, mw, 4), dtype=np.uint8)
    rgba[..., :3] = np.clip(grad, 0, 255).astype(np.uint8)
    rgba[..., 3] = np.array(mask)
    save_rgba(rgba, 'fuximind-wordmark.png')
else:
    print('SKIP fuximind-wordmark.png: no bold sans font found')
