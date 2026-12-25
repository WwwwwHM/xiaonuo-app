#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""生成问小诺 App 的「云白 · 靛蓝」主题素材（参考蚂蚁阿福 App 的浅色简洁 UI，2026-12-25）。

设计口径：
- 页面底色近白（#F5F6FC），只保留低饱和靛蓝 / 薰衣草 / 天青柔光，不再使用彩虹渐变与极光星点；
- 动态背景 app-bg.webp：540×1200 循环动画 WebP（24 帧 / 320ms，约 7.7s 一个循环），
  柔光团做周期性椭圆漂移，首尾帧一致可无缝循环；App 端 <image> 原生支持动态 WebP，浏览器预览同样支持；
- 主按钮 btn-gradient.png：靛蓝纯色微渐变（白字对比度 ≥ 4.9:1）；
- 卡片底 aurora-card.png：极浅靛蓝白渐变；
- spectrum.png：透明占位（旧版彩虹色条统一去掉，版式留白不变）；
- fuximind-wordmark.png：单色靛蓝字标（去掉彩虹字标）。

输出：xiaonuo-app/static/theme/*
用法：python tools/gen-theme-assets.py
"""
import math
import os

import numpy as np
from PIL import Image, ImageDraw, ImageFont

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'static', 'theme')
os.makedirs(OUT, exist_ok=True)

# 主题色（与 styles/app.css 保持一致）
BG_BASE_TOP = '#F8F9FE'
BG_BASE_BOTTOM = '#F1F3FB'
INDIGO_DARK = '#4B4BE8'


def rgb(h):
    h = h.lstrip('#')
    return np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)], dtype=np.float32)


def vertical_gradient(w, h, top, bottom):
    yy = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None, None]
    return rgb(top)[None, None, :] * (1.0 - yy) + rgb(bottom)[None, None, :] * yy + np.zeros((h, w, 1), dtype=np.float32)


def add_glow(img, cx, cy, rx, ry, color, alpha, power=2.0):
    """归一化坐标（0~1）的柔光团，叠加到 img（就地修改）。"""
    h, w, _ = img.shape
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    nx = (xx / max(w - 1, 1) - cx) / rx
    ny = (yy / max(h - 1, 1) - cy) / ry
    d = np.clip(1.0 - np.sqrt(nx * nx + ny * ny), 0.0, 1.0)
    a = (d ** power * alpha)[..., None]
    img[:] = img * (1.0 - a) + rgb(color)[None, None, :] * a
    return img


def save_rgb(img, name):
    arr = np.clip(img, 0, 255).astype(np.uint8)
    path = os.path.join(OUT, name)
    Image.fromarray(arr, 'RGB').save(path, optimize=True)
    print('OK', name, arr.shape[1], 'x', arr.shape[0], os.path.getsize(path) // 1024, 'KB')


def save_rgba(rgba, name):
    path = os.path.join(OUT, name)
    Image.fromarray(rgba, 'RGBA').save(path, optimize=True)
    print('OK', name, rgba.shape[1], 'x', rgba.shape[0], os.path.getsize(path) // 1024, 'KB')


# 1) 动态背景：云白底 + 3 个缓慢漂移的柔光团（靛蓝 / 薰衣草 / 天青）+ 1 个呼吸白光
def render_bg_frame(w, h, t, light=1.0):
    """t ∈ [0,1) 循环相位；light 为柔光强度系数（1=页面背景，可调淡）。"""
    img = vertical_gradient(w, h, BG_BASE_TOP, BG_BASE_BOTTOM)
    tau = 2.0 * math.pi
    # 靛蓝柔光：左上，绕小椭圆漂移
    add_glow(img, 0.14 + 0.14 * math.cos(tau * t), 0.12 + 0.09 * math.sin(tau * t),
             0.62, 0.30, '#BFC4FF', 0.74 * light, 2.0)
    # 薰衣草柔光：右侧中部
    add_glow(img, 0.88 + 0.12 * math.cos(tau * t + 2.1), 0.44 + 0.10 * math.sin(tau * t + 2.1),
             0.62, 0.26, '#D9CEFF', 0.70 * light, 2.0)
    # 天青柔光：左下
    add_glow(img, 0.24 + 0.14 * math.sin(tau * t + 4.0), 0.84 + 0.08 * math.cos(tau * t + 4.0),
             0.60, 0.24, '#C2DEFF', 0.64 * light, 2.0)
    # 呼吸白光：中下部，给画面一点通透感
    add_glow(img, 0.58 + 0.12 * math.cos(tau * t + 1.2), 0.62 + 0.10 * math.sin(tau * t + 1.2),
             0.55, 0.22, '#FFFFFF', 0.66 * light, 1.8)
    return img


BG_W, BG_H = 540, 1200
BG_FRAMES = 24
BG_DURATION_MS = 320
# 平滑浅色渐变在 8-bit 量化 + 有损 WebP 下容易出现色带，渲染时加 ±0.75 的细微抖动噪声打散色带
rng = np.random.default_rng(20261225)
frames = []
for i in range(BG_FRAMES):
    arr = render_bg_frame(BG_W, BG_H, i / BG_FRAMES) + rng.uniform(-0.75, 0.75, (BG_H, BG_W, 3)).astype(np.float32)
    arr = np.clip(arr, 0, 255).astype(np.uint8)
    frames.append(Image.fromarray(arr, 'RGB'))
bg_path = os.path.join(OUT, 'app-bg.webp')
frames[0].save(bg_path, 'WEBP', save_all=True, append_images=frames[1:], duration=BG_DURATION_MS, loop=0, quality=90, method=4)
print('OK app-bg.webp', BG_W, 'x', BG_H, len(frames), 'frames', os.path.getsize(bg_path) // 1024, 'KB')

# 2) 启动页 / 兜底静态背景（同一构图的首帧）
page = render_bg_frame(540, 960, 0.0)
save_rgb(page, 'aurora-page.png')

# 3) 主按钮：靛蓝纯色微渐变（白字对比度 ≥ 4.9:1）
btn = vertical_gradient(720, 120, '#6B6DF8', '#5456EE')
yy = np.linspace(0.0, 1.0, btn.shape[0], dtype=np.float32)[:, None, None]
sheen = np.clip((0.42 - yy) / 0.42, 0.0, 1.0) * 0.10
btn = btn * (1.0 - sheen) + np.array([255, 255, 255], dtype=np.float32)[None, None, :] * sheen
save_rgb(btn, 'btn-gradient.png')

# 4) 品牌卡 / 引导卡浅靛底（替代原极光卡片底图）
card = vertical_gradient(1080, 800, '#F2F3FF', '#FAFAFF')
add_glow(card, 0.92, 0.08, 0.60, 0.50, '#DCE0FF', 0.55, 2.0)
add_glow(card, 0.05, 0.98, 0.55, 0.45, '#E7E2FF', 0.45, 2.0)
save_rgb(card, 'aurora-card.png')

# 5) 横版横幅底（浅靛白，无星点无光束；当前页面已不再使用，保留素材口径统一）
banner = vertical_gradient(1080, 360, '#ECEEFF', '#F7F7FF')
add_glow(banner, 0.10, 0.30, 0.55, 0.85, '#D3D8FF', 0.55, 2.0)
add_glow(banner, 0.88, 0.70, 0.55, 0.80, '#E4DCFF', 0.50, 2.0)
save_rgb(banner, 'aurora-banner.png')

# 6) 旧彩虹规则线 → 透明占位（版式留白保留，视觉上不再出现彩色条）
placeholder = np.zeros((8, 8, 4), dtype=np.uint8)
save_rgba(placeholder, 'spectrum.png')


# 7) FuxiMind 字标：单色靛蓝（透明底）
def find_brand_font():
    for p in [
        'C:/Windows/Fonts/segoeuib.ttf',
        'C:/Windows/Fonts/seguisb.ttf',
        '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
        '/System/Library/Fonts/Supplemental/Arial Bold.ttf',
    ]:
        if os.path.exists(p):
            return p
    return None


font_path = find_brand_font()
if font_path:
    font = ImageFont.truetype(font_path, 168)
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
    mask = mask.crop(mask.getbbox())
    mw, mh = mask.size
    rgba = np.zeros((mh, mw, 4), dtype=np.uint8)
    rgba[..., :3] = np.clip(rgb(INDIGO_DARK), 0, 255).astype(np.uint8)
    rgba[..., 3] = np.array(mask)
    save_rgba(rgba, 'fuximind-wordmark.png')
else:
    print('SKIP fuximind-wordmark.png: no bold sans font found')
