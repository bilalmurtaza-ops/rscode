#!/usr/bin/env bun
// Offline generator for RSCode's multi-resolution Windows document icons (port/icons/win32/*.ico).
// Every icon is built from deterministic pure-path SVG geometry (no system font dependencies) using dual optical
// masters: crisp pixel-aligned 32-bit BGRA BMP DIB frames (16, 20, 24, 32 px) and compressed 32-bit PNG frames
// (48, 64, 96, 128, 256 px).
//
// Usage:
//   RESVG_MODULE=<path-to-@resvg/resvg-js> bun port/tools/windows/generate-file-icons.ts [--preview <dir>]

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import {
	BMP_ICON_SIZES,
	FILE_ICONS,
	type FileIconSpec,
	parseIcoDirectory,
	WIN32_ICON_SIZES,
} from './file-associations.ts';

interface ResvgPixelBuffer {
	width: number;
	height: number;
	pixels: Uint8Array;
}

interface ResvgConstructor {
	new (svg: string, options?: { fitTo?: { mode: 'width'; value: number } }): { render(): ResvgPixelBuffer };
}

interface GlyphDef {
	readonly width: number;
	readonly paths: readonly string[];
}

// Geometric sans glyphs in a normalized 0..width x 0..100 em-box (stroke paths with round caps/joins).
const GLYPHS: Record<string, GlyphDef> = {
	A: { width: 76, paths: ['M8 94 L38 8 L68 94', 'M18 66 H58'] },
	B: { width: 72, paths: ['M12 94 V8 H44 C60 8 64 20 64 28 C64 38 58 48 44 48 H12', 'M44 48 C62 48 66 60 66 72 C66 84 58 94 44 94 H12'] },
	C: { width: 72, paths: ['M64 26 C58 14 48 8 36 8 C18 8 8 24 8 51 C8 78 18 94 36 94 C48 94 58 88 64 76'] },
	E: { width: 64, paths: ['M58 8 H12 V94 H58', 'M12 50 H50'] },
	F: { width: 62, paths: ['M56 8 H12 V94', 'M12 50 H48'] },
	G: { width: 76, paths: ['M64 26 C58 14 48 8 36 8 C18 8 8 24 8 51 C8 78 18 94 36 94 C54 94 66 82 66 60 V52 H40'] },
	H: { width: 72, paths: ['M12 8 V94', 'M60 8 V94', 'M12 50 H60'] },
	I: { width: 34, paths: ['M17 8 V94'] },
	J: { width: 58, paths: ['M46 8 V68 C46 86 36 94 24 94 C14 94 8 88 6 80'] },
	K: { width: 72, paths: ['M12 8 V94', 'M62 8 L16 54', 'M32 38 L64 94'] },
	L: { width: 60, paths: ['M12 8 V94 H54'] },
	M: { width: 86, paths: ['M10 94 V8 L43 62 L76 8 V94'] },
	N: { width: 72, paths: ['M12 94 V8 L60 94 V8'] },
	O: { width: 78, paths: ['M39 8 C19 8 8 25 8 51 C8 77 19 94 39 94 C59 94 70 77 70 51 C70 25 59 8 39 8 Z'] },
	P: { width: 70, paths: ['M12 94 V8 H42 C58 8 64 20 64 33 C64 46 58 56 42 56 H12'] },
	Q: { width: 78, paths: ['M39 8 C19 8 8 25 8 51 C8 77 19 94 39 94 C59 94 70 77 70 51 C70 25 59 8 39 8 Z', 'M48 72 L70 96'] },
	R: { width: 72, paths: ['M12 94 V8 H44 C58 8 64 19 64 31 C64 43 58 52 44 52 H12', 'M42 52 L64 94'] },
	S: { width: 70, paths: ['M60 24 C55 13 46 8 34 8 C20 8 10 16 10 29 C10 42 20 46 36 50 C52 54 62 59 62 73 C62 86 51 94 35 94 C21 94 11 88 7 78'] },
	T: { width: 68, paths: ['M6 8 H62', 'M34 8 V94'] },
	U: { width: 72, paths: ['M12 8 V64 C12 84 22 94 36 94 C50 94 60 84 60 64 V8'] },
	V: { width: 76, paths: ['M8 8 L38 94 L68 8'] },
	W: { width: 96, paths: ['M8 8 L26 94 L48 34 L70 94 L88 8'] },
	X: { width: 72, paths: ['M10 8 L62 94', 'M62 8 L10 94'] },
	Y: { width: 72, paths: ['M8 8 L36 54 L64 8', 'M36 54 V94'] },
	'+': { width: 58, paths: ['M6 51 H52', 'M29 27 V75'] },
	'#': { width: 68, paths: ['M22 10 L14 92', 'M52 10 L44 92', 'M8 36 H62', 'M6 66 H60'] },
	'<': { width: 58, paths: ['M48 16 L10 51 L48 86'] },
	'>': { width: 58, paths: ['M10 16 L48 51 L10 86'] },
	'/': { width: 46, paths: ['M36 8 L10 94'] },
	'{': { width: 56, paths: ['M42 8 C28 8 24 15 24 28 V38 C24 46 18 51 10 51 C18 51 24 56 24 64 V74 C24 87 28 94 42 94'] },
	'}': { width: 56, paths: ['M14 8 C28 8 32 15 32 28 V38 C32 46 38 51 46 51 C38 51 32 56 32 64 V74 C32 87 28 94 14 94'] },
	'_': { width: 58, paths: ['M6 88 H52'] },
	'[': { width: 42, paths: ['M34 8 H14 V94 H34'] },
	']': { width: 42, paths: ['M8 8 H28 V94 H8'] },
	'↓': { width: 64, paths: ['M32 10 V88', 'M10 60 L32 88 L54 60'] },
};

// Renders crisp pure-path typography centered around (cx, cy) within maxWidth x targetHeight.
function renderGlyphLabel(
	text: string,
	cx: number,
	cy: number,
	targetHeight: number,
	maxWidth: number,
	strokeWidth: number,
	color: string,
): string {
	const chars = [...text];
	const gap = chars.length >= 4 ? 12 : 16;
	let totalEmWidth = 0;
	for (let i = 0; i < chars.length; i++) {
		const def = GLYPHS[chars[i]];
		if (!def) {
			throw new Error(`Missing geometric glyph definition for "${chars[i]}" in "${text}"`);
		}
		totalEmWidth += def.width + (i > 0 ? gap : 0);
	}
	const scale = Math.min(targetHeight / 100, maxWidth / totalEmWidth);
	const renderedWidth = totalEmWidth * scale;
	const renderedHeight = 100 * scale;
	const startX = cx - renderedWidth / 2;
	const startY = cy - renderedHeight / 2;
	const unscaledStroke = strokeWidth / scale;

	let cursorX = 0;
	const parts: string[] = [];
	for (let i = 0; i < chars.length; i++) {
		const def = GLYPHS[chars[i]];
		const d = def.paths.join(' ');
		parts.push(`<g transform="translate(${cursorX.toFixed(2)} 0)"><path d="${d}"/></g>`);
		cursorX += def.width + gap;
	}
	return `<g transform="translate(${startX.toFixed(2)} ${startY.toFixed(2)}) scale(${scale.toFixed(5)})" fill="none" stroke="${color}" stroke-width="${unscaledStroke.toFixed(2)}" stroke-linecap="round" stroke-linejoin="round">${parts.join('')}</g>`;
}

// Symmetric 8-tooth geometric gear centered at (0, 0).
function renderGearGeometry(outerRadius: number, toothW: number, toothH: number, ringR: number, ringStroke: number, color: string): string {
	const teeth = Array.from({ length: 8 }, (_, i) =>
		`<rect x="${(-toothW / 2).toFixed(2)}" y="${(-outerRadius).toFixed(2)}" width="${toothW}" height="${toothH}" rx="${(toothW * 0.2).toFixed(2)}" transform="rotate(${i * 45})"/>`,
	).join('');
	return `${teeth}<circle r="${ringR}" fill="none" stroke="${color}" stroke-width="${ringStroke}"/>`;
}

// RSCode cursor badge derived directly from port/AppIcon.icon/Assets/body.svg and eyes.svg.
function renderCursorBadge(x: number, y: number, size: number, haloColor: string, haloWidth: number, detailed: boolean): string {
	const rx = (size * 0.25).toFixed(2);
	const scale = (size / 1024).toFixed(6);
	const bodyAndEyes = detailed
		? `<rect x="322" y="172" width="380" height="680" rx="120" fill="#111111" transform="skewX(-10) translate(90 0)"/><g fill="#ffffff" transform="skewX(-10) translate(90 0)"><rect x="436" y="350" width="68" height="88" rx="14"/><rect x="560" y="350" width="68" height="88" rx="14"/></g>`
		: `<rect x="300" y="160" width="420" height="700" rx="120" fill="#111111" transform="skewX(-10) translate(90 0)"/>`;
	return [
		`<rect x="${(x - haloWidth).toFixed(2)}" y="${(y - haloWidth).toFixed(2)}" width="${(size + haloWidth * 2).toFixed(2)}" height="${(size + haloWidth * 2).toFixed(2)}" rx="${(Number(rx) + haloWidth * 0.7).toFixed(2)}" fill="${haloColor}"/>`,
		`<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${rx}" fill="#FF5C1F"/>`,
		`<g transform="translate(${x} ${y}) scale(${scale})">${bodyAndEyes}</g>`,
	].join('');
}

// Large optical master (256x256 viewBox, used for 48, 64, 96, 128, 256 px).
function renderLargeSvg(spec: FileIconSpec): string {
	if (spec.kind === 'workspace') {
		const cardPath = 'M44 14 H162 L212 64 V222 Q212 236 198 236 H44 Q30 236 30 222 V28 Q30 14 44 14 Z';
		return `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
			<path d="${cardPath}" transform="translate(0 5)" fill="#000000" fill-opacity="0.22"/>
			<path d="${cardPath}" fill="#191D26" stroke="#64748B" stroke-width="4"/>
			<path d="M162 14 V50 Q162 64 176 64 H212 Z" fill="#2A3140" stroke="#64748B" stroke-width="4" stroke-linejoin="round"/>
			<rect x="46" y="40" width="16" height="172" rx="5" fill="#FF5C1F"/>
			<rect x="74" y="40" width="54" height="172" rx="8" fill="#242A37" stroke="#3B4559" stroke-width="2"/>
			<rect x="84" y="56" width="34" height="8" rx="4" fill="#94A3B8"/>
			<rect x="84" y="76" width="28" height="8" rx="4" fill="#64748B"/>
			<rect x="92" y="96" width="26" height="8" rx="4" fill="#64748B"/>
			<rect x="84" y="116" width="32" height="8" rx="4" fill="#64748B"/>
			<rect x="138" y="80" width="56" height="68" rx="8" fill="#242A37" stroke="#3B4559" stroke-width="2"/>
			<rect x="148" y="94" width="32" height="8" rx="4" fill="#FF8A5C"/>
			<rect x="148" y="112" width="36" height="8" rx="4" fill="#64748B"/>
			<rect x="148" y="130" width="22" height="8" rx="4" fill="#64748B"/>
			${renderCursorBadge(148, 164, 76, '#191D26', 6, true)}
		</svg>`;
	}

	const sheetPath = 'M44 14 H162 L212 64 V222 Q212 236 198 236 H44 Q30 236 30 222 V28 Q30 14 44 14 Z';
	const foldPath = 'M162 14 V50 Q162 64 176 64 H212 Z';
	const codeLines = spec.kind === 'default'
		? [
			'<rect x="56" y="74" width="84" height="14" rx="7" fill="#64748B"/>',
			'<rect x="56" y="106" width="128" height="14" rx="7" fill="#94A3B8"/>',
			'<rect x="76" y="138" width="108" height="14" rx="7" fill="#94A3B8"/>',
			'<rect x="76" y="170" width="60" height="14" rx="7" fill="#CBD5E1"/>',
			'<rect x="56" y="202" width="72" height="14" rx="7" fill="#64748B"/>',
		].join('')
		: [
			'<rect x="56" y="174" width="74" height="10" rx="5" fill="#CBD5E1"/>',
			'<rect x="56" y="196" width="54" height="10" rx="5" fill="#DCE2EB"/>',
		].join('');

	return `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
		<defs>
			<linearGradient id="sheetGrad" x1="0" y1="0" x2="0" y2="1">
				<stop offset="0%" stop-color="#FFFFFF"/>
				<stop offset="100%" stop-color="#EFF3F8"/>
			</linearGradient>
		</defs>
		<path d="${sheetPath}" transform="translate(0 5)" fill="#0F172A" fill-opacity="0.14"/>
		<path d="${sheetPath}" fill="url(#sheetGrad)" stroke="#B6C0CE" stroke-width="4"/>
		<path d="M162 64 H212 V72 L162 64 Z" fill="#0F172A" fill-opacity="0.06"/>
		<path d="${foldPath}" fill="#DCE3EC" stroke="#B6C0CE" stroke-width="4" stroke-linejoin="round"/>
		${renderLargeEmblem(spec)}
		${codeLines}
		${renderCursorBadge(148, 164, 76, '#FFFFFF', 6, true)}
	</svg>`;
}

function renderLargeEmblem(spec: FileIconSpec): string {
	switch (spec.kind) {
		case 'default':
			return '';
		case 'badge': {
			const dualAccent = spec.secondaryAccent
				? `<path d="M74 72 H168 Q182 72 182 86 V85 H60 V86 Q60 72 74 72 Z" fill="${spec.secondaryAccent}" fill-opacity="0.95"/>`
				: '';
			const glyphY = spec.secondaryAccent ? 117 : 113;
			const glyphH = spec.largeGlyph.length >= 4 ? 30 : 37;
			const strokeW = spec.largeGlyph.length >= 4 ? 7.0 : 8.2;
			return [
				`<rect x="60" y="72" width="122" height="82" rx="16" fill="${spec.accent}"/>`,
				dualAccent,
				renderGlyphLabel(spec.largeGlyph, 121, glyphY, glyphH, 96, strokeW, '#FFFFFF'),
			].join('');
		}
		case 'markdown':
			return [
				`<rect x="60" y="74" width="122" height="78" rx="16" fill="none" stroke="${spec.accent}" stroke-width="8"/>`,
				renderGlyphLabel('M↓', 121, 113, 40, 92, 8.2, spec.accent),
			].join('');
		case 'gear':
			return `<g transform="translate(121 114)" fill="${spec.accent}">
				${renderGearGeometry(42, 16, 16, 25, 13, spec.accent)}
			</g>`;
		case 'orbit':
			return `<g transform="translate(121 114)" fill="none" stroke="${spec.accent}" stroke-width="6.5">
				<ellipse rx="48" ry="18"/>
				<ellipse rx="48" ry="18" transform="rotate(60)"/>
				<ellipse rx="48" ry="18" transform="rotate(120)"/>
				<circle r="8.5" fill="${spec.accent}" stroke="none"/>
			</g>`;
		case 'diamond':
			return `<g transform="translate(121 114)">
				<polygon points="-24,-34 24,-34 44,-8 0,40 -44,-8" fill="${spec.accent}"/>
				<polyline points="-44,-8 44,-8" fill="none" stroke="#FFFFFF" stroke-width="3.5" stroke-opacity="0.7"/>
				<polyline points="-24,-34 -12,-8 0,40 12,-8 24,-34" fill="none" stroke="#FFFFFF" stroke-width="3.5" stroke-opacity="0.7"/>
			</g>`;
		case 'chevron':
			return `<g transform="translate(121 118)">
				<polygon points="-48,-38 -28,-38 0,10 28,-38 48,-38 0,44" fill="${spec.accent}"/>
				<polygon points="-28,-38 -12,-38 0,-16 12,-38 28,-38 0,10" fill="#1E293B"/>
			</g>`;
		case 'containers':
			return `<g transform="translate(121 116)">
				<rect x="-46" y="4" width="92" height="22" rx="6" fill="${spec.accent}"/>
				<rect x="-36" y="-20" width="22" height="20" rx="3" fill="${spec.accent}"/>
				<rect x="-10" y="-20" width="22" height="20" rx="3" fill="${spec.accent}"/>
				<rect x="16" y="-20" width="22" height="20" rx="3" fill="${spec.accent}"/>
				<rect x="-10" y="-44" width="22" height="20" rx="3" fill="#60A5FA"/>
				<rect x="16" y="-44" width="22" height="20" rx="3" fill="#60A5FA"/>
			</g>`;
		case 'database':
			return `<g transform="translate(121 114)">
				<ellipse cx="0" cy="-24" rx="40" ry="13" fill="${spec.accent}"/>
				<path d="M-40 -24 V24 C-40 31 -22 37 0 37 C22 37 40 31 40 24 V-24 C40 -17 22 -11 0 -11 C-22 -11 -40 -17 -40 -24 Z" fill="${spec.accent}"/>
				<path d="M-40 -8 C-40 -1 -22 5 0 5 C22 5 40 -1 40 -8" fill="none" stroke="#FFFFFF" stroke-width="4" stroke-opacity="0.8"/>
				<path d="M-40 8 C-40 15 -22 21 0 21 C22 21 40 15 40 8" fill="none" stroke="#FFFFFF" stroke-width="4" stroke-opacity="0.8"/>
			</g>`;
		case 'planet':
			return `<g transform="translate(121 114)">
				<circle cx="-4" cy="4" r="34" fill="${spec.accent}"/>
				<circle cx="8" cy="-10" r="10" fill="#FFFFFF"/>
				<circle cx="34" cy="-32" r="9.5" fill="${spec.accent}"/>
			</g>`;
		case 'dart':
			return `<g transform="translate(121 114)">
				<polygon points="-40,-10 0,-38 38,0 20,28 -18,28" fill="${spec.accent}"/>
				<polygon points="-40,-10 -12,-10 20,28 -18,28" fill="#0369A1"/>
				<polygon points="-12,-10 0,-38 38,0 10,0" fill="#38BDF8"/>
			</g>`;
		case 'zig':
			return `<g transform="translate(121 114)">
				<rect x="-46" y="-40" width="92" height="80" rx="16" fill="${spec.accent}"/>
				<path d="M-24 -20 H24 L-24 20 H24" fill="none" stroke="#FFFFFF" stroke-width="11" stroke-linecap="square" stroke-linejoin="miter"/>
			</g>`;
		case 'workspace':
			return '';
	}
}

// Small optical master (32x32 viewBox, pixel-aligned for 16, 20, 24, 32 px BMP frames).
function renderSmallSvg(spec: FileIconSpec): string {
	if (spec.kind === 'workspace') {
		return `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
			<path d="M5 1.5 H20 L26.5 8 V29 Q26.5 30.5 25 30.5 H5 Q3.5 30.5 3.5 29 V3 Q3.5 1.5 5 1.5 Z" fill="#181C24" stroke="#8E9BB0" stroke-width="1.6"/>
			<rect x="6" y="6" width="3.5" height="20" rx="1" fill="#FF5C1F"/>
			<rect x="11.5" y="6" width="11" height="9" rx="1.5" fill="#334155"/>
			<rect x="11.5" y="17" width="8" height="9" rx="1.5" fill="#475569"/>
			${renderCursorBadge(19, 19, 12, '#181C24', 1.2, false)}
		</svg>`;
	}

	const sheetPath = 'M5 1.5 H20 L26.5 8 V29 Q26.5 30.5 25 30.5 H5 Q3.5 30.5 3.5 29 V3 Q3.5 1.5 5 1.5 Z';

	return `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
		<path d="${sheetPath}" fill="#FFFFFF" stroke="#8592A3" stroke-width="1.6"/>
		<path d="M20 1.5 V6.5 Q20 8 21.5 8 H26.5 Z" fill="#D4DCE7" stroke="#8592A3" stroke-width="1.4" stroke-linejoin="round"/>
		${renderSmallEmblem(spec)}
		${renderCursorBadge(19, 19, 12, '#FFFFFF', 1.3, false)}
	</svg>`;
}

function renderSmallEmblem(spec: FileIconSpec): string {
	switch (spec.kind) {
		case 'default':
			return [
				'<rect x="6.5" y="9" width="12" height="2.4" rx="1.2" fill="#64748B"/>',
				'<rect x="6.5" y="13.5" width="16" height="2.4" rx="1.2" fill="#94A3B8"/>',
				'<rect x="9.5" y="18" width="12" height="2.4" rx="1.2" fill="#94A3B8"/>',
				'<rect x="6.5" y="22.5" width="9" height="2.4" rx="1.2" fill="#64748B"/>',
			].join('');
		case 'badge':
		case 'markdown': {
			const dual = spec.secondaryAccent
				? `<path d="M3.5 9 H24.5 Q26.5 9 26.5 11 V11.4 H1.5 V11 Q1.5 9 3.5 9 Z" fill="${spec.secondaryAccent}"/>`
				: '';
			const glyphY = spec.secondaryAccent ? 16.4 : 15.8;
			const glyphH = spec.smallGlyph.length === 1 ? 8.2 : 7.6;
			return [
				`<rect x="1.5" y="9" width="25" height="13.5" rx="2.8" fill="${spec.accent}"/>`,
				dual,
				renderGlyphLabel(spec.smallGlyph, 14, glyphY, glyphH, 20.5, 1.85, '#FFFFFF'),
			].join('');
		}
		case 'gear':
			return `<g transform="translate(14 15.5)" fill="${spec.accent}">
				${renderGearGeometry(7.6, 3.0, 3.0, 4.4, 2.5, spec.accent)}
			</g>`;
		case 'orbit':
			return `<g transform="translate(14 15.5)" fill="none" stroke="${spec.accent}" stroke-width="1.7">
				<ellipse rx="8.2" ry="3.2"/>
				<ellipse rx="8.2" ry="3.2" transform="rotate(60)"/>
				<ellipse rx="8.2" ry="3.2" transform="rotate(120)"/>
				<circle r="1.8" fill="${spec.accent}" stroke="none"/>
			</g>`;
		case 'diamond':
			return `<polygon points="10,9.5 18,9.5 22,14.5 14,22.5 6,14.5" fill="${spec.accent}"/>`;
		case 'chevron':
			return `<g transform="translate(14 16)">
				<polygon points="-8,-6 -4.5,-6 0,2 4.5,-6 8,-6 0,7.5" fill="${spec.accent}"/>
				<polygon points="-4.5,-6 -1.8,-6 0,-2.5 1.8,-6 4.5,-6 0,1.5" fill="#1E293B"/>
			</g>`;
		case 'containers':
			return `<g transform="translate(14 15.5)">
				<rect x="-8" y="1" width="16" height="4.2" rx="1" fill="${spec.accent}"/>
				<rect x="-6.5" y="-3.5" width="3.8" height="3.5" rx="0.6" fill="${spec.accent}"/>
				<rect x="-1.8" y="-3.5" width="3.8" height="3.5" rx="0.6" fill="${spec.accent}"/>
				<rect x="2.9" y="-3.5" width="3.8" height="3.5" rx="0.6" fill="${spec.accent}"/>
				<rect x="-1.8" y="-7.6" width="3.8" height="3.4" rx="0.6" fill="#60A5FA"/>
			</g>`;
		case 'database':
			return `<g transform="translate(14 15.5)">
				<ellipse cx="0" cy="-4.5" rx="7" ry="2.4" fill="${spec.accent}"/>
				<path d="M-7 -4.5 V4.5 C-7 5.8 -3.9 7 0 7 C3.9 7 7 5.8 7 4.5 V-4.5 C7 -3.2 3.9 -2 0 -2 C-3.9 -2 -7 -3.2 -7 -4.5 Z" fill="${spec.accent}"/>
				<path d="M-7 0 C-7 1.2 -3.9 2.4 0 2.4 C3.9 2.4 7 1.2 7 0" fill="none" stroke="#FFFFFF" stroke-width="1.2"/>
			</g>`;
		case 'planet':
			return `<g transform="translate(14 15.5)">
				<circle cx="-1" cy="1" r="6" fill="${spec.accent}"/>
				<circle cx="1.2" cy="-1.4" r="1.8" fill="#FFFFFF"/>
				<circle cx="6.2" cy="-5.8" r="1.9" fill="${spec.accent}"/>
			</g>`;
		case 'dart':
			return `<g transform="translate(14 15.5)">
				<polygon points="-7.5,-2 0,-7.5 7,0 3.5,5.5 -3.5,5.5" fill="${spec.accent}"/>
				<polygon points="-2,-2 0,-7.5 7,0 2,0" fill="#38BDF8"/>
			</g>`;
		case 'zig':
			return `<g transform="translate(14 15.5)">
				<rect x="-8.5" y="-6.5" width="17" height="13" rx="2.5" fill="${spec.accent}"/>
				<path d="M-4.5 -3.5 H4.5 L-4.5 3.5 H4.5" fill="none" stroke="#FFFFFF" stroke-width="2.1" stroke-linecap="square"/>
			</g>`;
		case 'workspace':
			return '';
	}
}

const CRC_TABLE = (() => {
	const table = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) {
			c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
		}
		table[n] = c >>> 0;
	}
	return table;
})();

function crc32(bytes: Uint8Array): number {
	let crc = 0xffffffff;
	for (let i = 0; i < bytes.length; i++) {
		crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
	}
	return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
	const out = new Uint8Array(12 + data.length);
	const view = new DataView(out.buffer);
	view.setUint32(0, data.length, false);
	for (let i = 0; i < 4; i++) {
		out[4 + i] = type.charCodeAt(i);
	}
	out.set(data, 8);
	view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false);
	return out;
}

// Encodes top-down RGBA pixels as a max-compressed 32-bit RGBA PNG using Sub filtering.
function encodePng(width: number, height: number, rgba: Uint8Array): Uint8Array {
	const ihdr = new Uint8Array(13);
	const ihdrView = new DataView(ihdr.buffer);
	ihdrView.setUint32(0, width, false);
	ihdrView.setUint32(4, height, false);
	ihdr[8] = 8; // bit depth
	ihdr[9] = 6; // RGBA

	const rowBytes = width * 4;
	const filtered = new Uint8Array((1 + rowBytes) * height);
	for (let y = 0; y < height; y++) {
		const src = y * rowBytes;
		const dst = y * (1 + rowBytes);
		filtered[dst] = 1; // Sub filter
		for (let x = 0; x < rowBytes; x++) {
			const left = x >= 4 ? rgba[src + x - 4] : 0;
			filtered[dst + 1 + x] = (rgba[src + x] - left) & 0xff;
		}
	}

	const idat = new Uint8Array(deflateSync(filtered, { level: 9 }));
	const signature = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
	const chunks = [signature, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', new Uint8Array(0))];
	const total = chunks.reduce((sum, c) => sum + c.length, 0);
	const out = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) {
		out.set(chunk, offset);
		offset += chunk.length;
	}
	return out;
}

// Encodes top-down RGBA pixels into a 32-bit bottom-up BGRA BITMAPINFOHEADER + XOR + 1-bpp AND mask.
function encodeBmpFrame(width: number, height: number, rgba: Uint8Array): Uint8Array {
	const pixelBytes = width * height * 4;
	const maskStride = Math.ceil(width / 32) * 4;
	const maskBytes = maskStride * height;
	const buf = new Uint8Array(40 + pixelBytes + maskBytes);
	const view = new DataView(buf.buffer);

	view.setUint32(0, 40, true); // biSize
	view.setInt32(4, width, true);
	view.setInt32(8, height * 2, true); // XOR + AND combined height
	view.setUint16(12, 1, true); // biPlanes
	view.setUint16(14, 32, true); // biBitCount
	view.setUint32(16, 0, true); // BI_RGB
	view.setUint32(20, pixelBytes, true);

	for (let y = 0; y < height; y++) {
		const srcRow = (height - 1 - y) * width * 4;
		const dstRow = 40 + y * width * 4;
		const maskRow = 40 + pixelBytes + y * maskStride;
		for (let x = 0; x < width; x++) {
			const s = srcRow + x * 4;
			const d = dstRow + x * 4;
			const a = rgba[s + 3];
			buf[d] = rgba[s + 2]; // B
			buf[d + 1] = rgba[s + 1]; // G
			buf[d + 2] = rgba[s]; // R
			buf[d + 3] = a; // A
			if (a < 128) {
				buf[maskRow + (x >> 3)] |= 1 << (7 - (x & 7));
			}
		}
	}
	return buf;
}

function dibPayloadToPng(payload: Uint8Array, width: number, height: number): Uint8Array {
	const rgba = new Uint8Array(width * height * 4);
	for (let y = 0; y < height; y++) {
		const srcRow = 40 + (height - 1 - y) * width * 4;
		const dstRow = y * width * 4;
		for (let x = 0; x < width; x++) {
			const s = srcRow + x * 4;
			const d = dstRow + x * 4;
			rgba[d] = payload[s + 2];
			rgba[d + 1] = payload[s + 1];
			rgba[d + 2] = payload[s];
			rgba[d + 3] = payload[s + 3];
		}
	}
	return encodePng(width, height, rgba);
}

interface EncodedFrame {
	width: number;
	height: number;
	payload: Uint8Array;
}

function encodeIco(frames: readonly EncodedFrame[]): Uint8Array {
	const headerSize = 6 + frames.length * 16;
	const totalPayload = frames.reduce((sum, f) => sum + f.payload.length, 0);
	const out = new Uint8Array(headerSize + totalPayload);
	const view = new DataView(out.buffer);

	view.setUint16(0, 0, true);
	view.setUint16(2, 1, true);
	view.setUint16(4, frames.length, true);

	let offset = headerSize;
	for (let i = 0; i < frames.length; i++) {
		const frame = frames[i];
		const entryOffset = 6 + i * 16;
		out[entryOffset] = frame.width === 256 ? 0 : frame.width;
		out[entryOffset + 1] = frame.height === 256 ? 0 : frame.height;
		out[entryOffset + 2] = 0;
		out[entryOffset + 3] = 0;
		view.setUint16(entryOffset + 4, 1, true);
		view.setUint16(entryOffset + 6, 32, true);
		view.setUint32(entryOffset + 8, frame.payload.length, true);
		view.setUint32(entryOffset + 12, offset, true);
		out.set(frame.payload, offset);
		offset += frame.payload.length;
	}
	return out;
}

async function loadResvg(): Promise<ResvgConstructor> {
	const target = process.env.RESVG_MODULE ?? '@resvg/resvg-js';
	try {
		const mod = await import(target);
		return mod.Resvg;
	} catch {
		throw new Error(
			`Cannot load @resvg/resvg-js (${target}). Install @resvg/resvg-js in a scratch directory and set RESVG_MODULE=<path>.`,
		);
	}
}

function buildPreviewSvg(outDir: string, theme: 'light' | 'dark'): string {
	const previewSizes = [16, 24, 32, 48, 128] as const;
	const cols = 4;
	const cellW = 368;
	const cellH = 196;
	const pad = 28;
	const rows = Math.ceil(FILE_ICONS.length / cols);
	const width = pad * 2 + cols * cellW;
	const height = pad * 2 + 56 + rows * cellH;
	const bg = theme === 'light' ? '#FFFFFF' : '#191919';
	const cardBg = theme === 'light' ? '#F8FAFC' : '#23252A';
	const cardStroke = theme === 'light' ? '#E2E8F0' : '#32363F';
	const textColor = theme === 'light' ? '#0F172A' : '#E2E8F0';
	const subColor = theme === 'light' ? '#64748B' : '#94A3B8';

	const items: string[] = [];
	for (let i = 0; i < FILE_ICONS.length; i++) {
		const spec = FILE_ICONS[i];
		const col = i % cols;
		const row = Math.floor(i / cols);
		const x = pad + col * cellW;
		const y = pad + 56 + row * cellH;
		const entries = parseIcoDirectory(readFileSync(join(outDir, `${spec.name}.ico`)));
		const bySize = new Map(entries.map(e => [e.width, e]));

		items.push(`<rect x="${x}" y="${y}" width="${cellW - 14}" height="${cellH - 14}" rx="10" fill="${cardBg}" stroke="${cardStroke}" stroke-width="1"/>`);
		items.push(`<text x="${x + 14}" y="${y + 24}" font-family="Segoe UI, sans-serif" font-size="14" font-weight="600" fill="${textColor}">${spec.name}.ico</text>`);

		let cursorX = x + 16;
		for (const sz of previewSizes) {
			const entry = bySize.get(sz)!;
			const pngBytes = entry.format === 'png' ? entry.payload : dibPayloadToPng(entry.payload, sz, sz);
			const b64 = Buffer.from(pngBytes).toString('base64');
			const imgY = y + 32 + (128 - sz) / 2;
			items.push(`<image x="${cursorX}" y="${imgY}" width="${sz}" height="${sz}" href="data:image/png;base64,${b64}"/>`);
			items.push(`<text x="${cursorX + sz / 2}" y="${y + 174}" text-anchor="middle" font-family="Consolas, monospace" font-size="10" fill="${subColor}">${sz}</text>`);
			cursorX += sz + (sz >= 48 ? 14 : 11);
		}
	}

	return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
		<rect width="${width}" height="${height}" fill="${bg}"/>
		<text x="${pad}" y="${pad + 26}" font-family="Segoe UI, sans-serif" font-size="22" font-weight="700" fill="${textColor}">RSCode Win32 File Icons — ${theme.toUpperCase()} Explorer Audit (${FILE_ICONS.length} icons decoded directly from .ico frames)</text>
		${items.join('')}
	</svg>`;
}

async function main() {
	const Resvg = await loadResvg();
	const outDir = join(import.meta.dir, '../../icons/win32');
	mkdirSync(outDir, { recursive: true });

	let totalBytes = 0;
	let maxBytes = 0;
	for (const spec of FILE_ICONS) {
		const smallSvg = renderSmallSvg(spec);
		const largeSvg = renderLargeSvg(spec);
		const frames: EncodedFrame[] = [];

		for (const size of WIN32_ICON_SIZES) {
			const svg = BMP_ICON_SIZES.has(size) ? smallSvg : largeSvg;
			const rendered = new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render();
			if (rendered.width !== size || rendered.height !== size) {
				throw new Error(`Expected ${size}x${size} for ${spec.name}, got ${rendered.width}x${rendered.height}`);
			}
			const payload = BMP_ICON_SIZES.has(size)
				? encodeBmpFrame(size, size, rendered.pixels)
				: encodePng(size, size, rendered.pixels);
			frames.push({ width: size, height: size, payload });
		}

		const ico = encodeIco(frames);
		parseIcoDirectory(ico);
		writeFileSync(join(outDir, `${spec.name}.ico`), ico);
		totalBytes += ico.length;
		maxBytes = Math.max(maxBytes, ico.length);
	}
	console.log(`wrote ${FILE_ICONS.length} icons to ${outDir} (${(totalBytes / 1024).toFixed(1)} KiB total, max ${(maxBytes / 1024).toFixed(1)} KiB)`);

	const previewFlag = process.argv.indexOf('--preview');
	if (previewFlag >= 0) {
		const previewDir = process.argv[previewFlag + 1];
		if (!previewDir) {
			throw new Error('--preview requires an output directory argument');
		}
		mkdirSync(previewDir, { recursive: true });
		for (const theme of ['light', 'dark'] as const) {
			const svg = buildPreviewSvg(outDir, theme);
			const rendered = new Resvg(svg).render();
			const outFile = join(previewDir, `preview-${theme}.png`);
			writeFileSync(outFile, encodePng(rendered.width, rendered.height, rendered.pixels));
			console.log(`wrote ${outFile}`);
		}
	}
}

if (import.meta.main) {
	await main();
}
