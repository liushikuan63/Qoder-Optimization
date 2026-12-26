# Python Data Visualization

Professional data visualization using Python's leading visualization libraries (matplotlib, seaborn, plotly).

## Overview

Create publication-quality static charts, statistical visualizations, and interactive plots. This skill provides comprehensive examples and best practices for data-driven graphics.

## Features

### Static Visualizations (matplotlib + seaborn)
- Bar charts (simple, grouped, horizontal, stacked)
- Line plots (single/multiple series, time series, confidence intervals)
- Scatter plots (simple, regression, categorical, bubble)
- Heatmaps (simple, correlation matrices, labeled, diverging)
- Distribution plots (histogram, KDE, box, violin)
- Publication-quality export (PNG, SVG, PDF at 300 DPI)

### Interactive Visualizations (plotly)
- Hover tooltips, zoom, pan
- 3D plots and animations
- Export to HTML or PNG

### Included Resources
- **6 example scripts** - Ready-to-run demonstrations
- **4 reference guides** - Color, statistics, layouts and Plotly
- **SKILL.md** - Chart selection, examples and troubleshooting

## Setup

Use Python 3.9 or later. Copy the entire `python-programmer/references/python-dataviz` directory to a fresh workspace and enter the copy containing `pyproject.toml`. Run the examples in that copy to keep build files and outputs outside the installed skill.

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install .
```

With uv, run `uv venv .venv` and `uv pip install .` in the working copy. On Windows PowerShell, use `py -3 -m venv .venv` and `& .\.venv\Scripts\python.exe -m pip install .`. Run the examples with that same interpreter.

## Quick Start

```bash
# Generate all bar chart variations
python scripts/bar_chart.py

# Generate interactive HTML charts
python scripts/interactive.py

# Generate distribution plots
python scripts/distribution.py
```

### Create Your Own

```python
import matplotlib.pyplot as plt
import seaborn as sns

# Set professional style
sns.set_theme(style="whitegrid")

# Your data
data = {'Category A': 45, 'Category B': 62, 'Category C': 38}

# Create chart
plt.figure(figsize=(10, 6))
plt.bar(data.keys(), data.values(), color='#667eea', alpha=0.8)
plt.title('My Chart', fontsize=16, fontweight='bold')
plt.ylabel('Values', fontsize=12)
plt.grid(axis='y', alpha=0.3)
plt.tight_layout()

# Export
plt.savefig('output.png', dpi=300, bbox_inches='tight')
```

## Use Cases

### When to Use This Skill
- ✅ Data-driven charts from CSV, Excel, databases
- ✅ Statistical analysis and visualizations
- ✅ Complex datasets with multiple series
- ✅ Publication-quality graphics (papers, reports)
- ✅ Interactive web-ready charts

### When to Use SVG Instead
- ✅ Simple infographics
- ✅ Design-heavy graphics
- ✅ Full control over every visual element
- ✅ No data processing needed

## Example Output

The skill can generate professional charts like:
- Sales analysis dashboards
- Statistical distribution comparisons
- Correlation heatmaps
- Time series with confidence intervals
- Interactive 3D visualizations

See `scripts/` directory for complete examples.

## Documentation

- **SKILL.md** - Skill guide (library comparison, chart selection, troubleshooting)
- **references/colors.md** - Color palettes, accessibility, best practices
- **references/statistical.md** - Statistical visualization patterns and anti-patterns
- **references/layouts.md** - Multi-panel layouts
- **references/plotly-examples.md** - Interactive charts

## Dependencies

- matplotlib >= 3.8.0
- seaborn >= 0.13.0
- plotly >= 5.18.0
- pandas >= 2.1.0
- numpy >= 1.26.0
- kaleido >= 0.2.1

## Source and license

Matthew Gordon created the upstream skill for OpenClaw. `pyproject.toml` declares the MIT license and links to the [source project](https://github.com/matthew-a-gordon/python-dataviz-skill).

## Links

- [OpenClaw Documentation](https://docs.openclaw.ai)
- [ClawHub](https://clawhub.com)
- [OpenClaw Discord](https://discord.com/invite/clawd)
