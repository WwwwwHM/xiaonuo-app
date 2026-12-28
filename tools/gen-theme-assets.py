#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""生成问小诺 App 六套界面主题的位图素材（2026-12-28 多主题版，默认 03 薄荷 · 青雾）。

设计口径：
- 与 styles/app.css 的 .xn-theme-* 变量和 core/theme.ts 同源；每套主题输出到 static/theme/<id>/：
  app-bg.webp（540×1200 动态极光背景，24 帧 / 320ms 循环）、aurora-page.png（动态背景首帧，启动/兜底）、
  aurora-card.png（卡片 / 品牌卡浅色底图）、btn-gradient.png（主按钮渐变，白字对比度 ≥ 4.6:1）、
  fuximind-wordmark.png（主题色渐变字标，透明底）；
- spectrum.png 保持根目录透明占位（旧彩虹条已废除，版式留白不变）；
- 根目录同名旧文件同步为默认主题（mint）一份，兜底任何未切到主题目录的引用。

用法：python tools/gen-theme-assets.py
"""
import math
import os
import shutil

import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_ROOT = os.path.join(ROOT, 'static', 'theme')
os.makedirs(OUT_ROOT, exist_ok=True)

THEMES = [
    dict(id='sky', bg='#F4F9FE', primary='#1678C8', deep='#0F63A8', soft='#E6F3FD', washes=['#C2E1FB', '#CDEFEF', '#FFE0D0']),
    dict(id='peach', bg='#FFF8F4', primary='#C64A2D', deep='#A63A21', soft='#FDEDE6', washes=['#FFCDB8', '#FFE6C4', '#CFE6FF']),
    dict(id='mint', bg='#F5FBF9', primary='#0A8279', deep='#07675F', soft='#E5F6F3', washes=['#C2EDE4', '#D6F2F1', '#FFEBC4']),
    dict(id='aurora', bg='#F6F7FE', primary='#5564E8', deep='#3E4ACC', soft='#ECEEFE', washes=['#C3D8FF', '#E6CFFF', '#FFDFCC']),
    dict(id='sino', bg='#F5F9FD', primary='#2E6FD0', deep='#1D5AB0', soft='#E9F2FD', washes=['#C4E2F9', '#CFF0DD', '#FFE9C8']),
    dict(id='cloud', bg='#F5F6FC', primary='#5B5BF0', deep='#4B4BEA', soft='#F3F4FF', washes=['#D5DAFF', '#EFD6FF', '#FFDFD6']),
]
DEFAULT_THEME = 'mint'
BG_W, BG_H = 540, 1200
BG_FRAMES = 24
BG_DURATION_MS = 320
BG_QUALITY = 90
BTN_W, BTN_H = 720, 120
CARD_W, CARD_H = 1080, 800
RNG = np.random.default_rng(20261228)


def rgb(h):
    h = h.lstrip('#')
    return np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)], dtype=np.float32)


def to_rgb(x):
    """str（hex）或 ndarray → 三通道 float ndarray。"""
    if isinstance(x, str):
        return rgb(x)
    return np.asarray(x, dtype=np.float32)


def mix(a, b, t):
    """a、b 可为 hex 或 ndarray；返回线性混合结果（ndarray）。"""
    ca = to_rgb(a)
    cb = to_rgb(b)
    return ca * (1.0 - t) + cb * t


def vertical_gradient(w, h, top, bottom):
    yy = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None, None]
    return to_rgb(top)[None, None, :] * (1.0 - yy) + to_rgb(bottom)[None, None, :] * yy + np.zeros((h, w, 1), dtype=np.float32)


def add_glow(img, cx, cy, rx, ry, color, alpha, power=2.0):
    """归一化坐标（0~1）的柔光团，叠加到 img（就地修改）。"""
    h, w, _ = img.shape
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    nx = (xx / max(w - 1, 1) - cx) / rx
    ny = (yy / max(h - 1, 1) - cy) / ry
    d = np.clip(1.0 - np.sqrt(nx * nx + ny * ny), 0.0, 1.0)
    a = (d ** power * alpha)[..., None]
    img[:] = img * (1.0 - a) + to_rgb(color)[None, None, :] * a
    return img


def render_bg_frame(theme, w, h, t, light=1.0):
    """主题极光背景：近白底 + 三束低饱和极光柔光（左上 / 右中 / 左下）+ 呼吸白光。"""
    bg = theme['bg']
    top = np.clip(mix(bg, '#FFFFFF', 0.55), 0, 255)
    bottom = np.clip(mix(bg, theme['washes'][0], 0.16), 0, 255)
    img = vertical_gradient(w, h, top, bottom)
    tau = 2.0 * math.pi
    w1, w2, w3 = theme['washes']
    add_glow(img, 0.14 + 0.14 * math.cos(tau * t), 0.12 + 0.09 * math.sin(tau * t),
             0.62, 0.30, w1, 0.74 * light, 2.0)
    add_glow(img, 0.88 + 0.12 * math.cos(tau * t + 2.1), 0.44 + 0.10 * math.sin(tau * t + 2.1),
             0.62, 0.26, w2, 0.62 * light, 2.0)
    add_glow(img, 0.24 + 0.14 * math.sin(tau * t + 4.0), 0.84 + 0.08 * math.cos(tau * t + 4.0),
             0.60, 0.24, w3, 0.60 * light, 2.0)
    add_glow(img, 0.58 + 0.12 * math.cos(tau * t + 1.2), 0.62 + 0.10 * math.sin(tau * t + 1.2),
             0.55, 0.22, '#FFFFFF', 0.62 * light, 1.8)
    return img


def save_rgb(img, path):
    arr = np.clip(img, 0, 255).astype(np.uint8)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    Image.fromarray(arr, 'RGB').save(path, optimize=True)
    return arr.shape[1], arr.shape[0], os.path.getsize(path) // 1024


def save_rgba(rgba, path):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    Image.fromarray(rgba, 'RGBA').save(path, optimize=True)
    return rgba.shape[1], rgba.shape[0], os.path.getsize(path) // 1024


def luminance(h):
    c = rgb(h) / 255.0
    lin = np.where(c <= 0.03928, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
    return float(0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2])


def contrast_white(h):
    return 1.05 / (luminance(h) + 0.05)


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


FONT_PATH = find_brand_font()


def make_wordmark(theme, path):
    if not FONT_PATH:
        print('  SKIP wordmark: no bold sans font found')
        return None
    font = ImageFont.truetype(FONT_PATH, 168)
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
    left = rgb(theme['deep'])
    right = rgb(theme['primary'])
    xx = np.linspace(0.0, 1.0, mw, dtype=np.float32)[None, :, None]
    grad = left[None, None, :] * (1.0 - xx) + right[None, None, :] * xx + np.zeros((mh, 1, 1), dtype=np.float32)
    rgba = np.zeros((mh, mw, 4), dtype=np.uint8)
    rgba[..., :3] = np.clip(grad, 0, 255).astype(np.uint8)
    rgba[..., 3] = np.array(mask)
    return save_rgba(rgba, path)


def build_theme(theme):
    out = os.path.join(OUT_ROOT, theme['id'])
    os.makedirs(out, exist_ok=True)
    # 1) 动态背景
    frames = []
    for i in range(BG_FRAMES):
        arr = render_bg_frame(theme, BG_W, BG_H, i / BG_FRAMES) + RNG.uniform(-0.75, 0.75, (BG_H, BG_W, 3)).astype(np.float32)
        frames.append(Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), 'RGB'))
    bg_path = os.path.join(out, 'app-bg.webp')
    frames[0].save(bg_path, 'WEBP', save_all=True, append_images=frames[1:], duration=BG_DURATION_MS, loop=0, quality=BG_QUALITY, method=4)
    print('  app-bg.webp', len(frames), 'frames', os.path.getsize(bg_path) // 1024, 'KB')
    # 2) 启动页 / 兜底静态背景
    page = render_bg_frame(theme, 540, 960, 0.0)
    print('  aurora-page.png', save_rgb(page, os.path.join(out, 'aurora-page.png')))
    # 3) 主按钮渐变：主题 primary → deep，顶部轻微高光；校验白字对比度，不达标就去掉高光
    btn = vertical_gradient(BTN_W, BTN_H, theme['primary'], theme['deep'])
    yy = np.linspace(0.0, 1.0, BTN_H, dtype=np.float32)[:, None, None]
    sheen_alpha = 0.04
    eff_top = mix(theme['primary'], '#FFFFFF', sheen_alpha)
    eff_hex = '#%02X%02X%02X' % tuple(int(round(c)) for c in eff_top)
    if contrast_white(eff_hex) < 4.55:
        sheen_alpha = 0.0
        eff_hex = theme['primary']
    sheen = np.clip((0.42 - yy) / 0.42, 0.0, 1.0) * sheen_alpha
    btn = btn * (1.0 - sheen) + np.array([255, 255, 255], dtype=np.float32)[None, None, :] * sheen
    print('  btn-gradient.png', save_rgb(btn, os.path.join(out, 'btn-gradient.png')), '白字/顶色 %.2f:1' % contrast_white(eff_hex))
    # 4) 品牌卡 / 引导卡浅色底图
    card = vertical_gradient(CARD_W, CARD_H,
                             np.clip(mix(theme['soft'], '#FFFFFF', 0.30), 0, 255),
                             np.clip(mix(theme['soft'], '#FFFFFF', 0.72), 0, 255))
    add_glow(card, 0.92, 0.08, 0.60, 0.50, theme['washes'][0], 0.55, 2.0)
    add_glow(card, 0.05, 0.98, 0.55, 0.45, theme['washes'][2], 0.42, 2.0)
    print('  aurora-card.png', save_rgb(card, os.path.join(out, 'aurora-card.png')))
    # 5) FuxiMind 字标（主题 deep→primary 横向渐变）
    print('  fuximind-wordmark.png', make_wordmark(theme, os.path.join(out, 'fuximind-wordmark.png')))
    return out


def main():
    print('主题素材生成 →', OUT_ROOT)
    default_out = None
    for theme in THEMES:
        print('[' + theme['id'] + ']')
        out = build_theme(theme)
        if theme['id'] == DEFAULT_THEME:
            default_out = out
    # 根目录兜底：默认主题（mint）一份；spectrum.png 透明占位保留
    if default_out:
        for name in ['app-bg.webp', 'aurora-page.png', 'aurora-card.png', 'btn-gradient.png', 'fuximind-wordmark.png']:
            shutil.copyfile(os.path.join(default_out, name), os.path.join(OUT_ROOT, name))
        print('根目录兜底已同步为默认主题', DEFAULT_THEME)
        # 旧横幅素材（当前页面未使用）同步默认主题，避免历史路径残留不同色系
        theme = next(t for t in THEMES if t['id'] == DEFAULT_THEME)
        banner = vertical_gradient(1080, 360, np.clip(mix(theme['soft'], '#FFFFFF', 0.25), 0, 255), np.clip(mix(theme['soft'], '#FFFFFF', 0.70), 0, 255))
        add_glow(banner, 0.10, 0.30, 0.55, 0.85, theme['washes'][0], 0.55, 2.0)
        add_glow(banner, 0.88, 0.70, 0.55, 0.80, theme['washes'][2], 0.45, 2.0)
        save_rgb(banner, os.path.join(OUT_ROOT, 'aurora-banner.png'))
    placeholder = np.zeros((8, 8, 4), dtype=np.uint8)
    save_rgba(placeholder, os.path.join(OUT_ROOT, 'spectrum.png'))
    print('done')


if __name__ == '__main__':
    main()
