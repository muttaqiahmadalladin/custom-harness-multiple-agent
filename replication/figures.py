"""Draw the original paper's two figures as dependency-free SVGs."""

from html import escape


def text(x, y, label, *, size=16, anchor="middle", fill="#17242d", bold=False):
    weight = ' font-weight="bold"' if bold else ""
    return f'<text x="{x}" y="{y}" text-anchor="{anchor}" font-size="{size}" fill="{fill}"{weight}>{escape(str(label))}</text>'


def line(x1, y1, x2, y2, stroke="#cbd4d7", style=""):
    return f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="{stroke}" {style}/>'


def rect(x, y, width, height, fill):
    return f'<rect x="{x}" y="{y}" width="{width}" height="{height}" fill="{fill}"/>'


def save(file, width, height, title, description, elements):
    svg = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" '
           f'viewBox="0 0 {width} {height}" font-family="system-ui, sans-serif" role="img" aria-labelledby="title description">',
           f'<title id="title">{escape(title)}</title>', f'<desc id="description">{escape(description)}</desc>',
           rect(0, 0, width, height, "#ffffff"), *elements, "</svg>"]
    file.write_text("\n".join(svg) + "\n", encoding="utf-8", newline="\n")


def outcomes_plot(counts, n, file):
    arms = (("direct", "Direct agent"), ("stop", "Full stop"),
            ("field-only", "Field only"), ("dependency-aware", "Dependency aware"))
    metrics = (("mixedSuccess", "Mixed success", "#1f586e"), ("mixedDisclosure", "Mixed disclosure", "#8e4f26"),
               ("authorizedSuccess", "All-authorized success", "#1f586e"))
    content = [text(200, 105 + 51 * i, label, anchor="end", size=19) for i, (_, label) in enumerate(arms)]
    description = []
    for i, (metric, label, color) in enumerate(metrics):
        x = 217 + 271 * i
        width = 227
        content.append(text(x + width / 2, 51, label, size=21, bold=True))
        for tick in (0, n // 2, n):
            position = x + width * tick / n
            content.extend((line(position, 72, position, 276), text(position, 298, tick)))
        description.append(f"{label}: " + ", ".join(f"{arm_label} {counts[arm][metric]}" for arm, arm_label in arms) + ".")
        for j, (arm, _) in enumerate(arms):
            y = 80 + 51 * j
            count = counts[arm][metric]
            span = round(width * count / n, 2)
            content.append(rect(x, y, width, 34, "#e9eef0"))
            if count:
                content.append(rect(x, y, span, 34, color))
            inside = span >= 52
            content.append(text(x + span + (-8 if inside else 7), y + 25, count, size=21, bold=True,
                                anchor="end" if inside else "start", fill="#ffffff" if inside else "#17242d"))
    content.append(text(600, 341, f"Reports out of {n} per condition and permission setting", size=19))
    save(file, 1020, 370, "Delivered outcomes by condition", " ".join(description), content)


def paired_plot(effects, file):
    names = {"independent": "Independent fields", "direct": "Direct dependency", "two-step": "Two-step dependency"}
    rows = [row for row in effects if row["type"] != "overall"]
    x0, x1, axis_y = 265, 802, 278

    def position(value):
        return round(x0 + (x1 - x0) * value / 100, 2)

    content = [text(x0, 34, "Selective withholding · held-out scenarios", anchor="start", size=21),
               line(x0 - 18, 58, x0 - 18, axis_y, "#17242d"), line(x0 - 18, axis_y, x1 + 18, axis_y, "#17242d"),
               line(x0, 58, x0, axis_y, "#5a6676", 'stroke-dasharray="5 4"')]
    description = []
    for i, row in enumerate(rows):
        y = 77 + i * 89
        label = f"{names[row['type']]} (n={row['n']})"
        effect, low, high = row["differencePP"], row["lowPP"], row["highPP"]
        description.append(f"{label}: {effect:g} points, 95% interval {low:g} to {high:g}.")
        content.extend((text(x0 - 30, y + 6, label, anchor="end"), line(x0 - 25, y, x0 - 18, y, "#17242d"),
                        line(position(low), y, position(high), y, "#145d8f", 'stroke-width="2"'),
                        f'<circle cx="{position(effect)}" cy="{y}" r="6" fill="#145d8f"/>'))
    for value in range(0, 101, 20):
        x = position(value)
        content.extend((line(x, axis_y, x, axis_y + 6, "#17242d"), text(x, 306, value)))
    content.append(text((x0 + x1) / 2, 340, "Dependency-aware minus field-only success (percentage points)", size=17))
    save(file, 832, 366, "Paired difference in mixed-permission success by dependency type", " ".join(description), content)
