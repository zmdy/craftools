<div align="center">
  <img src="assets/logo-craftools.svg" alt="CrafTools Logo" width="150" />
  
  <p><strong>The Open Source Editing & Customization Studio for Stationery</strong></p>

  <!-- Badges -->
  <img src="https://img.shields.io/badge/JavaScript-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black" alt="JavaScript" />
  <img src="https://img.shields.io/badge/CSS3-1572B6?style=for-the-badge&logo=css3&logoColor=white" alt="CSS3" />
  <img src="https://img.shields.io/badge/HTML5-E34F26?style=for-the-badge&logo=html5&logoColor=white" alt="HTML5" />
  <img src="https://img.shields.io/badge/License-GPL_v3-blue?style=for-the-badge" alt="License" />
</div>

---

CrafTool Studio is a web-based graphic editor for custom stationery, design studios, and album production. It manipulates visual elements with millimeter precision and exports print-ready files.

## Key Features

### Image Manipulation
* Zoom, pan, and rotate images inside dynamic containers.
* Real-time CSS filters for brightness, contrast, saturation, and grayscale.
* Background blur (Smart Fill) generated from the main image to fill empty areas or add depth.
* Cropping and framing with `object-fit` modes (`cover`, `contain`).

### Text and Typography
* In-place canvas editing with Google Fonts and custom API fonts.
* Controls for color, alignment, size, and stacking order (`z-index`).

### Album and Grid Generator (AlbumTool)
* Calculates photos per page from the selected paper size (A4, A5, and others).
* Synchronized business card grids where editing one card updates every copy on the page.
* Drag-and-drop slot reordering.

## Technical Architecture

CrafTools uses Object-Oriented modules and native Web Components.

### Web Components Core
The core element is `<craftools-element>`, a Custom Element that handles:
* Drag, resize, and rotate interactions.
* Separation between element content and UI controls.
* Native CSS units (`mm`, `px`, `cm`) so screen dimensions match print output.

### Inheritance System (BaseTool)
Tools (Image, Text, Album, and others) extend `BaseTool`, which gives them:
* Shared border, radius, padding, and `z-index` controls.
* Global style copy and paste across compatible element types.

### Grid Engine (LayoutGrid)
A decoupled utility using CSS Grid to lay out templates with margins, bleeds, and spacing.

## Export & Printing (PdfExport)

`PdfExport` flattens dynamic elements into static output before printing:
1. Converts Web Components into static HTML/CSS.
2. Preserves image resolution and applied filters.
3. Adds `@page` rules so the browser uses each page's exact paper size.

## Getting Started

### Requirements

| Dependency | Minimum version |
|---|---|
| Node.js | 18+ |
| PHP | 8.0+ with `pdo_sqlite` |

Writable server directories: `craftools_api/storage/`, `craftools_api/logs/`, `craftools_api/api/`

### Local Development

```bash
# 1. Install dependencies
cd craftools
npm install

# 2. Start the dev server (hot reload at http://localhost:5173)
npm run dev
```

> The PHP API (`craftools_api/`) must run on a separate PHP-capable server.  
> Quick option for local testing: `php -S localhost:8080 -t ../craftools_api`

### Build for Production

```bash
npm run build
```

Output is written to `craftools/dist/`. Deploy those files to your web server's public root.

### Deployment Checklist

1. Run `npm run build`
2. Upload `craftools/dist/` contents to the web root
3. Upload `craftools_api/` alongside it
4. Ensure API directories are writable:
   ```bash
   chmod -R 755 craftools_api/storage craftools_api/logs
   ```
5. Confirm the API base URL in `craftools/settings/` matches your server path

### Type Checking

```bash
npm run typecheck   # TS check without emitting files (use in CI or pre-commit)
```

## Development Guide

* Language: Vanilla JavaScript (ES6+), migrating incrementally to TypeScript.
* Build: Vite 8 and TypeScript 5 (`npm run dev`, `npm run build`).
* Styling: CSS variables, Grid, and Flexbox.
* UI assets: Material Symbols icons and DM Sans font.
* Interactions: PointerEvents for mouse and touch input.

## License

This program is free software distributed under the terms of the **GNU General Public License v3**. See the license file for more details.

---
<div align="center">
  <i>CrafTools - Technology for Creativity.</i>
</div>
