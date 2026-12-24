#!/usr/bin/env python3
"""Generate crisp 81x81 tabBar icons for the mini program."""
from PIL import Image, ImageDraw

SIZE = 81
SCALE = 4
CANVAS = SIZE * SCALE
INACTIVE = (140, 149, 166, 255)
ACTIVE = (22, 119, 255, 255)
OUT = "miniprogram/assets/tab"


def new_canvas():
    return Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))


def draw_workbench(draw, color):
    s = SCALE
    # roof
    draw.polygon(
        [(16 * s, 38 * s), (40.5 * s, 16 * s), (65 * s, 38 * s)],
        fill=color,
    )
    # body
    draw.rounded_rectangle([22 * s, 36 * s, 59 * s, 66 * s], radius=4 * s, fill=color)
    # door cutout
    draw.rounded_rectangle([35 * s, 46 * s, 46 * s, 66 * s], radius=2 * s, fill=(0, 0, 0, 0))


def draw_property(draw, color):
    s = SCALE
    draw.rounded_rectangle([18 * s, 18 * s, 63 * s, 66 * s], radius=5 * s, fill=color)
    gap = (0, 0, 0, 0)
    for row in range(3):
        for col in range(2):
            x = 26 * s + col * 16 * s
            y = 26 * s + row * 12 * s
            draw.rounded_rectangle([x, y, x + 10 * s, y + 8 * s], radius=1.5 * s, fill=gap)


def draw_bill(draw, color):
    s = SCALE
    draw.rounded_rectangle([22 * s, 14 * s, 59 * s, 68 * s], radius=5 * s, fill=color)
    gap = (0, 0, 0, 0)
    draw.rounded_rectangle([30 * s, 26 * s, 51 * s, 30 * s], radius=2 * s, fill=gap)
    draw.rounded_rectangle([30 * s, 36 * s, 51 * s, 40 * s], radius=2 * s, fill=gap)
    draw.rounded_rectangle([30 * s, 46 * s, 44 * s, 50 * s], radius=2 * s, fill=gap)


def draw_mine(draw, color):
    s = SCALE
    draw.ellipse([29 * s, 14 * s, 52 * s, 37 * s], fill=color)
    draw.pieslice([18 * s, 40 * s, 63 * s, 78 * s], start=200, end=340, fill=color)
    draw.rounded_rectangle([18 * s, 52 * s, 63 * s, 68 * s], radius=10 * s, fill=color)


DRAWERS = {
    "workbench": draw_workbench,
    "property": draw_property,
    "bill": draw_bill,
    "mine": draw_mine,
}


def punch_cutouts(img):
    """Turn fully transparent holes back after drawing filled shapes."""
    return img


def render(name, color, path):
    img = new_canvas()
    draw = ImageDraw.Draw(img)
    DRAWERS[name](draw, color)
    # Recreate cutouts with destination-out by redrawing on a mask.
    if name == "workbench":
        mask = Image.new("L", (CANVAS, CANVAS), 0)
        md = ImageDraw.Draw(mask)
        s = SCALE
        md.rounded_rectangle([35 * s, 46 * s, 46 * s, 66 * s], radius=2 * s, fill=255)
        clear = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
        img = Image.composite(clear, img, mask)
    elif name == "property":
        mask = Image.new("L", (CANVAS, CANVAS), 0)
        md = ImageDraw.Draw(mask)
        s = SCALE
        for row in range(3):
            for col in range(2):
                x = 26 * s + col * 16 * s
                y = 26 * s + row * 12 * s
                md.rounded_rectangle([x, y, x + 10 * s, y + 8 * s], radius=1.5 * s, fill=255)
        clear = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
        img = Image.composite(clear, img, mask)
    elif name == "bill":
        mask = Image.new("L", (CANVAS, CANVAS), 0)
        md = ImageDraw.Draw(mask)
        s = SCALE
        md.rounded_rectangle([30 * s, 26 * s, 51 * s, 30 * s], radius=2 * s, fill=255)
        md.rounded_rectangle([30 * s, 36 * s, 51 * s, 40 * s], radius=2 * s, fill=255)
        md.rounded_rectangle([30 * s, 46 * s, 44 * s, 50 * s], radius=2 * s, fill=255)
        clear = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
        img = Image.composite(clear, img, mask)
    img = img.resize((SIZE, SIZE), Image.Resampling.LANCZOS)
    img.save(path, "PNG")


def main():
    import os

    os.makedirs(OUT, exist_ok=True)
    for name in DRAWERS:
        render(name, INACTIVE, os.path.join(OUT, name + ".png"))
        render(name, ACTIVE, os.path.join(OUT, name + "-active.png"))
    print("wrote 8 tab icons")


if __name__ == "__main__":
    main()
