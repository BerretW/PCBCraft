import type {
  EagleBoard,
  EagleCircle,
  EagleElement,
  EagleLibrary,
  EagleNet,
  EagleNetClass,
  EaglePackage,
  EaglePart,
  EaglePolygon,
  EagleProject,
  EagleRect,
  EagleSchematic,
  EagleSignal,
  EagleSymbol,
  EagleWire,
  GridUnit,
} from '../types/eagle';
import { getProjectNetClasses } from './netRules';
import { parseDruLengthToMm, parseLayerSetupLayers, serializeEagleDruFile } from './eagleDru';
import { getDeviceVariants } from './deviceVariants';
import { parsePadTransition, PAD_TRANSITION_COMMENT } from './padTransitionRules';
import { parseRoutingRegionRules, ROUTING_RULES_COMMENT } from './routingRegions';

function esc(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function fmt(n: number): string {
  return Number.isFinite(n) ? Number(n.toFixed(4)).toString() : '0';
}

function formatRot(rot: number, mirrored?: boolean): string {
  const norm = ((Math.round(rot) % 360) + 360) % 360;
  return `${mirrored ? 'M' : ''}R${norm}`;
}

function parseRot(rotAttr: string | null): { rot: number; mirrored: boolean } {
  if (!rotAttr) return { rot: 0, mirrored: false };
  const mirrored = rotAttr.includes('M');
  const match = rotAttr.match(/R(\d+(?:\.\d+)?)/);
  const rot = match ? parseFloat(match[1]) % 360 : 0;
  return { rot, mirrored };
}

function cleanXmlText(xml: string): string {
  // Strip UTF-8 BOM and illegal XML 1.0 control characters that break DOMParser mid-file
  return xml
    .replace(/^\uFEFF/, '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
}

function parseXmlDocument(xml: string): Document {
  const parser = new DOMParser();
  const cleaned = cleanXmlText(xml);
  let doc = parser.parseFromString(cleaned, 'application/xml');
  if (doc.querySelector('parsererror')) {
    // Recovery pass for legacy EAGLE .lbr/.sch files containing unescaped '&' in descriptions/values
    const repaired = cleaned.replace(
      /&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/g,
      '&amp;'
    );
    const retryDoc = parser.parseFromString(repaired, 'application/xml');
    if (!retryDoc.querySelector('parsererror')) {
      doc = retryDoc;
    }
  }
  return doc;
}

export function decodeEagleFileBuffer(buffer: ArrayBuffer): string {
  // Sniff XML prolog encoding (some older EAGLE 6.x files use ISO-8859-1 or windows-1250)
  const headBytes = new Uint8Array(buffer.slice(0, Math.min(256, buffer.byteLength)));
  const headAscii = Array.from(headBytes)
    .map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : ' '))
    .join('');
  const encMatch = headAscii.match(/encoding\s*=\s*["']([^"']+)["']/i);
  const declared = encMatch?.[1]?.trim().toLowerCase();
  if (declared && declared !== 'utf-8' && declared !== 'utf8') {
    try {
      return new TextDecoder(declared).decode(buffer);
    } catch {
      // Fallback to UTF-8 if encoding label isn't supported by browser
    }
  }
  return new TextDecoder('utf-8').decode(buffer);
}

function cleanEagleDescription(raw: string | null | undefined, fallback: string): string {
  if (!raw) return fallback;
  const stripped = raw
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/?(?:p|div|b|i|u|strong|em|h[1-6]|a|ul|ol|li|font|span|hr|table|tr|td)[^>]*>/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return stripped || fallback;
}

function gridUnitToMm(value: number, unitDist: string | null): number {
  if (!Number.isFinite(value) || value <= 0) return 1.27;
  switch ((unitDist || 'mm').toLowerCase()) {
    case 'inch':
      return value * 25.4;
    case 'mil':
      return value * 0.0254;
    case 'mic':
      return value * 0.001;
    case 'mm':
    default:
      return value;
  }
}

function serializeSymbolXml(sym: EagleSymbol, compact = false): string {
  const pad = compact ? '' : '          ';
  const wrap = compact ? '' : '        ';
  const wires = sym.wires
    .map(
      (w) =>
        `${pad}<wire x1="${fmt(w.x1)}" y1="${fmt(w.y1)}" x2="${fmt(w.x2)}" y2="${fmt(w.y2)}" width="${fmt(w.width)}" layer="${w.layer}"${w.curve ? ` curve="${fmt(w.curve)}"` : ''}/>`
    )
    .join('\n');
  const rects = sym.rects
    .map(
      (r) =>
        `${pad}<rectangle x1="${fmt(r.x1)}" y1="${fmt(r.y1)}" x2="${fmt(r.x2)}" y2="${fmt(r.y2)}" layer="${r.layer}"/>`
    )
    .join('\n');
  const circles = sym.circles
    .map(
      (c) =>
        `${pad}<circle x="${fmt(c.x)}" y="${fmt(c.y)}" radius="${fmt(c.radius)}" width="${fmt(c.width)}" layer="${c.layer}"/>`
    )
    .join('\n');
  const texts = sym.texts
    .map(
      (t) =>
        `${pad}<text x="${fmt(t.x)}" y="${fmt(t.y)}" size="${fmt(t.size)}" layer="${t.layer}"${t.rot || t.mirrored ? ` rot="${formatRot(t.rot || 0, t.mirrored)}"` : ''}>${esc(t.value)}</text>`
    )
    .join('\n');
  const pins = sym.pins
    .map(
      (p) =>
        `${pad}<pin name="${esc(p.name)}" x="${fmt(p.x)}" y="${fmt(p.y)}"${p.visible && p.visible !== 'both' ? ` visible="${p.visible}"` : ''} length="${p.length}" direction="${p.direction}" rot="R${p.rot}"/>`
    )
    .join('\n');

  const inner = [wires, rects, circles, texts, pins].filter(Boolean).join('\n');
  return `${wrap}<symbol name="${esc(sym.name)}">\n${inner}\n${wrap}</symbol>`;
}

function serializePackageXml(pkg: EaglePackage, compact = false): string {
  const pad = compact ? '' : '          ';
  const wrap = compact ? '' : '        ';
  const desc = pkg.description ? `${pad}<description>${esc(pkg.description)}</description>` : '';
  const wires = pkg.wires
    .map(
      (w) =>
        `${pad}<wire x1="${fmt(w.x1)}" y1="${fmt(w.y1)}" x2="${fmt(w.x2)}" y2="${fmt(w.y2)}" width="${fmt(w.width)}" layer="${w.layer}"${w.curve ? ` curve="${fmt(w.curve)}"` : ''}/>`
    )
    .join('\n');
  const rects = pkg.rects
    .map(
      (r) =>
        `${pad}<rectangle x1="${fmt(r.x1)}" y1="${fmt(r.y1)}" x2="${fmt(r.x2)}" y2="${fmt(r.y2)}" layer="${r.layer}"/>`
    )
    .join('\n');
  const circles = pkg.circles
    .map(
      (c) =>
        `${pad}<circle x="${fmt(c.x)}" y="${fmt(c.y)}" radius="${fmt(c.radius)}" width="${fmt(c.width)}" layer="${c.layer}"/>`
    )
    .join('\n');
  const texts = pkg.texts
    .map(
      (t) =>
        `${pad}<text x="${fmt(t.x)}" y="${fmt(t.y)}" size="${fmt(t.size)}" layer="${t.layer}"${t.rot || t.mirrored ? ` rot="${formatRot(t.rot || 0, t.mirrored)}"` : ''}>${esc(t.value)}</text>`
    )
    .join('\n');
  const smds = pkg.smds
    .map(
      (s) =>
        `${pad}<smd name="${esc(s.name)}" x="${fmt(s.x)}" y="${fmt(s.y)}" dx="${fmt(s.dx)}" dy="${fmt(s.dy)}" layer="${s.layer}"${s.roundness ? ` roundness="${Math.round(s.roundness)}"` : ''}${s.rot ? ` rot="R${Math.round(s.rot)}"` : ''}/>`
    )
    .join('\n');
  const pads = pkg.pads
    .map(
      (p) =>
        `${pad}<pad name="${esc(p.name)}" x="${fmt(p.x)}" y="${fmt(p.y)}" drill="${fmt(p.drill)}"${p.diameterAuto ? '' : ` diameter="${fmt(p.diameter)}"`} shape="${p.shape || 'round'}"${p.rot ? ` rot="R${Math.round(p.rot)}"` : ''}/>`
    )
    .join('\n');
  const holes = pkg.holes
    .map((h) => `${pad}<hole x="${fmt(h.x)}" y="${fmt(h.y)}" drill="${fmt(h.drill)}"/>`)
    .join('\n');

  const inner = [desc, wires, rects, circles, texts, smds, pads, holes].filter(Boolean).join('\n');
  return `${wrap}<package name="${esc(pkg.name)}">\n${inner}\n${wrap}</package>`;
}

export function serializeLibraryToXml(lib: EagleLibrary, compact = false): string {
  const packagesXml = Object.values(lib.packages).map((p) => serializePackageXml(p, compact)).join('\n');
  const symbolsXml = Object.values(lib.symbols).map((s) => serializeSymbolXml(s, compact)).join('\n');
  const i1 = compact ? '' : '        ';
  const i2 = compact ? '' : '          ';
  const i3 = compact ? '' : '            ';
  const i4 = compact ? '' : '              ';
  const devicesetsXml = Object.values(lib.devicesets)
    .map((ds) => {
      const gatesList =
        ds.gates && ds.gates.length > 0
          ? ds.gates
          : [{ name: 'G$1', symbol: ds.symbolName, x: 0, y: 0 }];
      const gatesXml = gatesList
        .map(
          (g) =>
            `${i3}<gate name="${esc(g.name)}" symbol="${esc(g.symbol)}" x="${fmt(g.x)}" y="${fmt(g.y)}"${g.addlevel ? ` addlevel="${esc(g.addlevel)}"` : ''}/>`
        )
        .join('\n');

      const variantsList = getDeviceVariants(ds);

      const devicesXml = variantsList
        .map((v) => {
          const pkgAttr = v.packageName && v.packageName !== 'SUPPLY_NONE' ? ` package="${esc(v.packageName)}"` : '';
          const connectsXml = v.connects
            .map((c) => `${i4}<connect gate="${esc(c.gate)}" pin="${esc(c.pin)}" pad="${esc(c.pad)}"/>`)
            .join('\n');
          const techs = v.technologies && v.technologies.length > 0 ? v.technologies : [''];
          const techsXml = techs.map((t) => `${i4}<technology name="${esc(t)}"/>`).join('\n');
          return `${i3}<device name="${esc(v.name)}"${pkgAttr}>
${connectsXml ? `${i3}<connects>\n${connectsXml}\n${i3}</connects>\n` : ''}${i3}<technologies>
${techsXml}
${i3}</technologies>
${i3}</device>`;
        })
        .join('\n');

      return `${i1}<deviceset name="${esc(ds.name)}" prefix="${esc(ds.prefix)}"${ds.userValue ? ' uservalue="yes"' : ''}>
${i2}<description>${esc(ds.description)}</description>
${i2}<gates>
${gatesXml}
${i2}</gates>
${i2}<devices>
${devicesXml}
${i2}</devices>
${i1}</deviceset>`;
    })
    .join('\n');

  if (compact) {
    return `<?xml version="1.0" encoding="utf-8"?><eagle version="9.6.2"><drawing><library name="${esc(lib.name.replace(/\.lbr$/i, ''))}"><description>${esc(lib.description)}</description><packages>\n${packagesXml}\n</packages><symbols>\n${symbolsXml}\n</symbols><devicesets>\n${devicesetsXml}\n</devicesets></library></drawing></eagle>`;
  }

  return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE eagle SYSTEM "eagle.dtd">
<eagle version="9.6.2">
  <drawing>
    <settings>
      <setting alwaysvectorfont="no"/>
      <setting verticaltext="up"/>
    </settings>
    <grid distance="0.1" unitdist="inch" unit="inch" style="lines" multiple="1" display="yes" altdistance="0.01" altunitdist="inch" altunit="inch"/>
    <library name="${esc(lib.name.replace(/\.lbr$/i, ''))}">
      <description>${esc(lib.description)}</description>
      <packages>
${packagesXml}
      </packages>
      <symbols>
${symbolsXml}
      </symbols>
      <devicesets>
${devicesetsXml}
      </devicesets>
    </library>
  </drawing>
</eagle>
`;
}

/** EAGLE permits managed and unmanaged libraries to share a name and a
 * package name. Our local model keys by library name, so encode the managed
 * identity in a portable name shared by schematic and board imports. */
function embeddedLibraryName(name: string, urn: string | null): string {
  const clean = name.replace(/\.lbr$/i, '');
  return urn ? `${clean}__${urn.replace(/[^a-zA-Z0-9_-]/g, '_')}` : clean;
}
function parseEmbeddedLibrary(node: Element): EagleLibrary {
  const name = embeddedLibraryName(node.getAttribute('name') || 'embedded', node.getAttribute('urn'));
  const clone = node.cloneNode(true) as Element;
  clone.setAttribute('name', name);
  return parseLibraryXml(`<eagle version="9.6.2"><drawing>${clone.outerHTML}</drawing></eagle>`, name);
}

export function parseLibraryXml(xml: string, fallbackName = 'imported.lbr'): EagleLibrary {
  const doc = parseXmlDocument(xml);
  const libEl = doc.querySelector('library');
  if (!libEl) {
    throw new Error('Neplatný EAGLE .lbr soubor: chybí element <library>.');
  }

  const rawName = libEl.getAttribute('name') || fallbackName.replace(/\.lbr$/i, '');
  const name = rawName.toLowerCase().endsWith('.lbr') ? rawName : `${rawName}.lbr`;
  const description = cleanEagleDescription(
    libEl.querySelector(':scope > description')?.textContent,
    'Imported Autodesk EAGLE library'
  );

  const symbols: Record<string, EagleSymbol> = {};
  libEl.querySelectorAll('symbols > symbol').forEach((symEl) => {
    const symName = symEl.getAttribute('name') || 'SYM';
    const wires: EagleWire[] = [];
    symEl.querySelectorAll('wire').forEach((w, idx) => {
      const curveAttr = w.getAttribute('curve');
      const curve = curveAttr ? parseFloat(curveAttr) : undefined;
      wires.push({
        id: `sw_${idx}`,
        x1: parseFloat(w.getAttribute('x1') || '0'),
        y1: parseFloat(w.getAttribute('y1') || '0'),
        x2: parseFloat(w.getAttribute('x2') || '0'),
        y2: parseFloat(w.getAttribute('y2') || '0'),
        width: parseFloat(w.getAttribute('width') || '0.254'),
        layer: parseInt(w.getAttribute('layer') || '94', 10),
        curve: curve && Number.isFinite(curve) ? curve : undefined,
      });
    });
    // Convert EAGLE <frame x1 y1 x2 y2> borders (e.g., FRAME1 schematic sheet frame) into outline wires
    symEl.querySelectorAll('frame').forEach((f, idx) => {
      const x1 = parseFloat(f.getAttribute('x1') || '0');
      const y1 = parseFloat(f.getAttribute('y1') || '0');
      const x2 = parseFloat(f.getAttribute('x2') || '0');
      const y2 = parseFloat(f.getAttribute('y2') || '0');
      const layer = parseInt(f.getAttribute('layer') || '94', 10);
      wires.push(
        { id: `sf_${idx}_0`, x1, y1, x2, y2: y1, width: 0.254, layer },
        { id: `sf_${idx}_1`, x1: x2, y1, x2, y2, width: 0.254, layer },
        { id: `sf_${idx}_2`, x1: x2, y1: y2, x2: x1, y2, width: 0.254, layer },
        { id: `sf_${idx}_3`, x1, y1: y2, x2: x1, y2: y1, width: 0.254, layer }
      );
    });
    const rects = Array.from(symEl.querySelectorAll('rectangle')).map((r) => ({
      x1: parseFloat(r.getAttribute('x1') || '0'),
      y1: parseFloat(r.getAttribute('y1') || '0'),
      x2: parseFloat(r.getAttribute('x2') || '0'),
      y2: parseFloat(r.getAttribute('y2') || '0'),
      layer: parseInt(r.getAttribute('layer') || '94', 10),
    }));
    const circles = Array.from(symEl.querySelectorAll('circle')).map((c) => ({
      x: parseFloat(c.getAttribute('x') || '0'),
      y: parseFloat(c.getAttribute('y') || '0'),
      radius: parseFloat(c.getAttribute('radius') || '0.5'),
      width: parseFloat(c.getAttribute('width') || '0.254'),
      layer: parseInt(c.getAttribute('layer') || '94', 10),
    }));
    const texts = Array.from(symEl.querySelectorAll('text')).map((t, idx) => {
      const { rot, mirrored } = parseRot(t.getAttribute('rot'));
      return {
        id: `st_${idx}`,
        x: parseFloat(t.getAttribute('x') || '0'),
        y: parseFloat(t.getAttribute('y') || '0'),
        size: parseFloat(t.getAttribute('size') || '1.524'),
        layer: parseInt(t.getAttribute('layer') || '95', 10),
        value: t.textContent || '',
        rot: rot || undefined,
        mirrored: mirrored || undefined,
      };
    });
    const pins = Array.from(symEl.querySelectorAll('pin')).map((p) => {
      const visAttr = p.getAttribute('visible') as 'off' | 'pad' | 'pin' | 'both' | null;
      return {
        name: p.getAttribute('name') || '1',
        x: parseFloat(p.getAttribute('x') || '0'),
        y: parseFloat(p.getAttribute('y') || '0'),
        length: (p.getAttribute('length') as 'point' | 'short' | 'middle' | 'long') || 'short',
        direction: (p.getAttribute('direction') as 'nc' | 'in' | 'out' | 'io' | 'oc' | 'pwr' | 'pas' | 'hiz' | 'sup') || 'pas',
        rot: parseRot(p.getAttribute('rot')).rot,
        visible: visAttr || undefined,
      };
    });
    symbols[symName] = { name: symName, wires, rects, circles, texts, pins };
  });

  const packages: Record<string, EaglePackage> = {};
  libEl.querySelectorAll('packages > package').forEach((pkgEl) => {
    const pkgName = pkgEl.getAttribute('name') || 'PKG';
    const wires: EagleWire[] = Array.from(pkgEl.querySelectorAll('wire')).map((w, idx) => {
      const curveAttr = w.getAttribute('curve');
      const curve = curveAttr ? parseFloat(curveAttr) : undefined;
      return {
        id: `pw_${idx}`,
        x1: parseFloat(w.getAttribute('x1') || '0'),
        y1: parseFloat(w.getAttribute('y1') || '0'),
        x2: parseFloat(w.getAttribute('x2') || '0'),
        y2: parseFloat(w.getAttribute('y2') || '0'),
        width: parseFloat(w.getAttribute('width') || '0.127'),
        layer: parseInt(w.getAttribute('layer') || '21', 10),
        curve: curve && Number.isFinite(curve) ? curve : undefined,
      };
    });
    const rects = Array.from(pkgEl.querySelectorAll('rectangle')).map((r) => ({
      x1: parseFloat(r.getAttribute('x1') || '0'),
      y1: parseFloat(r.getAttribute('y1') || '0'),
      x2: parseFloat(r.getAttribute('x2') || '0'),
      y2: parseFloat(r.getAttribute('y2') || '0'),
      layer: parseInt(r.getAttribute('layer') || '21', 10),
    }));
    const circles = Array.from(pkgEl.querySelectorAll('circle')).map((c) => ({
      x: parseFloat(c.getAttribute('x') || '0'),
      y: parseFloat(c.getAttribute('y') || '0'),
      radius: parseFloat(c.getAttribute('radius') || '0.5'),
      width: parseFloat(c.getAttribute('width') || '0.127'),
      layer: parseInt(c.getAttribute('layer') || '21', 10),
    }));
    const texts = Array.from(pkgEl.querySelectorAll('text')).map((t, idx) => {
      const { rot, mirrored } = parseRot(t.getAttribute('rot'));
      return {
        id: `pt_${idx}`,
        x: parseFloat(t.getAttribute('x') || '0'),
        y: parseFloat(t.getAttribute('y') || '0'),
        size: parseFloat(t.getAttribute('size') || '1.0'),
        layer: parseInt(t.getAttribute('layer') || '25', 10),
        value: t.textContent || '',
        rot,
        mirrored,
      };
    });
    const smds = Array.from(pkgEl.querySelectorAll('smd')).map((s) => {
      const rotParsed = parseRot(s.getAttribute('rot'));
      const roundAttr = s.getAttribute('roundness');
      return {
        name: s.getAttribute('name') || '1',
        x: parseFloat(s.getAttribute('x') || '0'),
        y: parseFloat(s.getAttribute('y') || '0'),
        dx: parseFloat(s.getAttribute('dx') || '1'),
        dy: parseFloat(s.getAttribute('dy') || '1'),
        layer: parseInt(s.getAttribute('layer') || '1', 10),
        roundness: roundAttr ? parseFloat(roundAttr) : undefined,
        rot: rotParsed.rot || undefined,
      };
    });
    const pads = Array.from(pkgEl.querySelectorAll('pad')).map((p) => {
      const rotParsed = parseRot(p.getAttribute('rot'));
      const drill = parseFloat(p.getAttribute('drill') || '0.8');
      const diamAttr = p.getAttribute('diameter');
      const restringAnnular = Math.min(0.508, Math.max(0.254, drill * 0.25));
      const autoDia = Number((drill + 2 * restringAnnular).toFixed(4));
      const parsedDia = diamAttr && diamAttr !== 'auto' ? parseFloat(diamAttr) : autoDia;
      return {
        name: p.getAttribute('name') || '1',
        x: parseFloat(p.getAttribute('x') || '0'),
        y: parseFloat(p.getAttribute('y') || '0'),
        drill,
        diameter: Number.isFinite(parsedDia) && parsedDia > 0 ? parsedDia : autoDia,
        diameterAuto: !diamAttr || diamAttr === 'auto' || !Number.isFinite(parsedDia) || parsedDia <= 0,
        shape: (p.getAttribute('shape') as 'round' | 'square' | 'octagon' | 'long') || 'round',
        rot: rotParsed.rot || undefined,
      };
    });
    const holes = Array.from(pkgEl.querySelectorAll('hole')).map((h, idx) => ({
      id: `ph_${idx}`,
      x: parseFloat(h.getAttribute('x') || '0'),
      y: parseFloat(h.getAttribute('y') || '0'),
      drill: parseFloat(h.getAttribute('drill') || '3.2'),
    }));
    packages[pkgName] = {
      name: pkgName,
      description: pkgEl.querySelector(':scope > description')?.textContent?.trim(),
      wires,
      rects,
      circles,
      texts,
      smds,
      pads,
      holes,
    };
  });

  const devicesets: EagleLibrary['devicesets'] = {};
  libEl.querySelectorAll('devicesets > deviceset').forEach((dsEl) => {
    const dsName = dsEl.getAttribute('name') || 'DEVICE';
    const prefix = dsEl.getAttribute('prefix') || 'U';
    const dsDesc = cleanEagleDescription(dsEl.querySelector(':scope > description')?.textContent, dsName);

    const gates = Array.from(dsEl.querySelectorAll('gates > gate')).map((g, idx) => ({
      name: g.getAttribute('name') || `G$${idx + 1}`,
      symbol: g.getAttribute('symbol') || '',
      x: parseFloat(g.getAttribute('x') || '0'),
      y: parseFloat(g.getAttribute('y') || '0'),
      addlevel: g.getAttribute('addlevel') || undefined,
    }));

    const variants = Array.from(dsEl.querySelectorAll('devices > device')).map((devEl) => ({
      name: devEl.getAttribute('name') || '',
      packageName: devEl.getAttribute('package') || '',
      connects: Array.from(devEl.querySelectorAll('connects > connect')).map((c) => ({
        gate: c.getAttribute('gate') || gates[0]?.name || 'G$1',
        pin: c.getAttribute('pin') || '1',
        pad: c.getAttribute('pad') || '1',
      })),
      technologies: Array.from(devEl.querySelectorAll('technologies > technology')).map(
        (t) => t.getAttribute('name') || ''
      ),
    }));

    const primaryGate = gates[0];
    const primaryVariant = variants.find((v) => v.packageName) || variants[0];
    const symbolName = primaryGate?.symbol || Object.keys(symbols)[0] || '';
    const rawPkgName = primaryVariant?.packageName || '';
    const isSupplySymbol = Boolean(symbols[symbolName]?.pins.some((p) => p.direction === 'sup'));
    const packageName = rawPkgName || (isSupplySymbol ? 'SUPPLY_NONE' : '');
    const connects = primaryVariant?.connects || [];
    const techName = primaryVariant?.technologies?.find((t) => t.length > 0) || dsName;

    devicesets[dsName] = {
      name: dsName,
      prefix,
      description: dsDesc,
      userValue: dsEl.getAttribute('uservalue') === 'yes',
      symbolName,
      packageName,
      defaultValue: techName,
      connects,
      gates: gates.length > 0 ? gates : undefined,
      variants: variants.length > 0 ? variants : undefined,
    };
  });

  const safeId = `lib_${name.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 48)}_${Date.now().toString(36)}`;
  return {
    id: safeId,
    name,
    description,
    enabled: true,
    builtIn: false,
    symbols,
    packages,
    devicesets,
    updatedAt: new Date().toISOString(),
  };
}

export function serializeSchematicToXml(project: EagleProject, libraries: EagleLibrary[]): string {
  const { schematic } = project;
  const usedLibNamesLower = new Set(schematic.parts.map((p) => p.library.replace(/\.lbr$/i, '').toLowerCase()));
  // Merge matching libraries by name so custom/embedded definitions take precedence over built-in defaults
  const mergedByLibName = new Map<string, EagleLibrary>();
  const orderedLibs = [
    ...libraries.filter((l) => l.builtIn),
    ...libraries.filter((l) => !l.builtIn),
  ];
  for (const lib of orderedLibs) {
    const baseName = lib.name.replace(/\.lbr$/i, '');
    const key = baseName.toLowerCase();
    if (!usedLibNamesLower.has(key)) continue;
    const prev = mergedByLibName.get(key);
    if (!prev) {
      mergedByLibName.set(key, {
        ...lib,
        name: baseName,
        packages: { ...lib.packages },
        symbols: { ...lib.symbols },
        devicesets: { ...lib.devicesets },
      });
    } else {
      mergedByLibName.set(key, {
        ...prev,
        packages: { ...prev.packages, ...lib.packages },
        symbols: { ...prev.symbols, ...lib.symbols },
        devicesets: { ...prev.devicesets, ...lib.devicesets },
      });
    }
  }

  const embeddedLibs = Array.from(mergedByLibName.values())
    .map((lib) => {
      const pkgs = Object.values(lib.packages).map((p) => serializePackageXml(p, true)).join('\n');
      const syms = Object.values(lib.symbols).map((s) => serializeSymbolXml(s, true)).join('\n');
      const dss = Object.values(lib.devicesets)
        .map((ds) => {
          const gatesList =
            ds.gates && ds.gates.length > 0
              ? ds.gates
              : [{ name: 'G$1', symbol: ds.symbolName, x: 0, y: 0 }];
          const gatesXml = gatesList
            .map(
              (g) =>
                `<gate name="${esc(g.name)}" symbol="${esc(g.symbol)}" x="${fmt(g.x)}" y="${fmt(g.y)}"${g.addlevel ? ` addlevel="${esc(g.addlevel)}"` : ''}/>`
            )
            .join('');
          const variantsList = getDeviceVariants(ds);
          const devicesXml = variantsList
            .map((v) => {
              const pkgAttr = v.packageName && v.packageName !== 'SUPPLY_NONE' ? ` package="${esc(v.packageName)}"` : '';
              const connects = v.connects
                .map((c) => `<connect gate="${esc(c.gate)}" pin="${esc(c.pin)}" pad="${esc(c.pad)}"/>`)
                .join('');
              return `<device name="${esc(v.name)}"${pkgAttr}>${connects ? `<connects>${connects}</connects>` : ''}</device>`;
            })
            .join('');
          return `<deviceset name="${esc(ds.name)}" prefix="${esc(ds.prefix)}"><gates>${gatesXml}</gates><devices>${devicesXml}</devices></deviceset>`;
        })
        .join('\n');
      return `<library name="${esc(lib.name)}"><packages>\n${pkgs}\n</packages><symbols>\n${syms}\n</symbols><devicesets>\n${dss}\n</devicesets></library>`;
    })
    .join('\n');

  const partsXml = schematic.parts
    .map((p) => {
      if (p.attachments && p.attachments.length > 0) {
        const jsonPayload = esc(JSON.stringify(p.attachments));
        return `      <part name="${esc(p.name)}" library="${esc(p.library)}" deviceset="${esc(p.deviceset)}" device="${esc(p.device || '')}" value="${esc(p.value)}">\n        <attribute name="EAGLE_ATTACHMENTS_JSON" value="${jsonPayload}"/>\n      </part>`;
      }
      return `      <part name="${esc(p.name)}" library="${esc(p.library)}" deviceset="${esc(p.deviceset)}" device="${esc(p.device || '')}" value="${esc(p.value)}"/>`;
    })
    .join('\n');

  // Determine all sheets to serialize
  const maxRefSheet = Math.max(
    1,
    ...(schematic.sheets || []).map((s) => s.number),
    ...schematic.instances.map((i) => i.sheet || 1),
    ...schematic.plainWires.map((w) => w.sheet || 1),
    ...schematic.plainTexts.map((t) => t.sheet || 1),
    ...schematic.nets.flatMap((n) => n.segments.map((s) => s.sheet || 1))
  );

  const sheetMap = new Map<number, string>();
  for (const s of schematic.sheets || []) {
    const baseDesc = s.description || `Sheet ${s.number}`;
    const encodedDesc = s.group?.trim() ? `[${s.group.trim()}] ${baseDesc}` : baseDesc;
    sheetMap.set(s.number, encodedDesc);
  }
  for (let num = 1; num <= maxRefSheet; num++) {
    if (!sheetMap.has(num)) {
      sheetMap.set(num, `Sheet ${num}`);
    }
  }
  const orderedSheetNums = Array.from(sheetMap.keys()).sort((a, b) => a - b);

  const sheetsXml = orderedSheetNums
    .map((sheetNum) => {
      const sheetDesc = sheetMap.get(sheetNum) || `Sheet ${sheetNum}`;
      const sheetPlainWiresXml = schematic.plainWires
        .filter((w) => (w.sheet || 1) === sheetNum)
        .map(
          (w) =>
            `          <wire x1="${fmt(w.x1)}" y1="${fmt(w.y1)}" x2="${fmt(w.x2)}" y2="${fmt(w.y2)}" width="${fmt(w.width)}" layer="${w.layer}"${w.curve ? ` curve="${fmt(w.curve)}"` : ''}/>`
        )
        .join('\n');

      const sheetPlainTextsXml = schematic.plainTexts
        .filter((t) => (t.sheet || 1) === sheetNum)
        .map(
          (t) =>
            `          <text x="${fmt(t.x)}" y="${fmt(t.y)}" size="${fmt(t.size)}" layer="${t.layer}"${t.rot || t.mirrored ? ` rot="${formatRot(t.rot || 0, t.mirrored)}"` : ''}>${esc(t.value)}</text>`
        )
        .join('\n');

      const sheetInstancesXml = schematic.instances
        .filter((i) => (i.sheet || 1) === sheetNum)
        .map(
          (i) =>
            `          <instance part="${esc(i.part)}" gate="${esc(i.gate)}" x="${fmt(i.x)}" y="${fmt(i.y)}" rot="${formatRot(i.rot, i.mirrored)}"/>`
        )
        .join('\n');

      const sheetNetsXml = schematic.nets
        .map((net) => {
          const sheetSegments = net.segments.filter((seg) => (seg.sheet || 1) === sheetNum);
          if (sheetSegments.length === 0) return '';
          const segs = sheetSegments
            .map((seg) => {
              const pinrefs = seg.pinrefs
                .map((pr) => `              <pinref part="${esc(pr.part)}" gate="${esc(pr.gate)}" pin="${esc(pr.pin)}"/>`)
                .join('\n');
              const wires = seg.wires
                .map(
                  (w) =>
                    `              <wire x1="${fmt(w.x1)}" y1="${fmt(w.y1)}" x2="${fmt(w.x2)}" y2="${fmt(w.y2)}" width="${fmt(w.width)}" layer="${w.layer}"/>`
                )
                .join('\n');
              const junctions = seg.junctions
                .map((j) => `              <junction x="${fmt(j.x)}" y="${fmt(j.y)}"/>`)
                .join('\n');
              const labels = seg.labels
                .map(
                  (l) =>
                    `              <label x="${fmt(l.x)}" y="${fmt(l.y)}" size="${fmt(l.size)}" layer="${l.layer}"${l.rot ? ` rot="R${Math.round(l.rot)}"` : ''}${l.xref ? ' xref="yes"' : ''}/>`
                )
                .join('\n');
              return `            <segment>\n${[pinrefs, wires, junctions, labels].filter(Boolean).join('\n')}\n            </segment>`;
            })
            .join('\n');
          return `          <net name="${esc(net.name)}" class="${net.netClass}">\n${segs}\n          </net>`;
        })
        .filter(Boolean)
        .join('\n');

      return `        <sheet>
          <description>${esc(sheetDesc)}</description>
          <plain>
${[sheetPlainWiresXml, sheetPlainTextsXml].filter(Boolean).join('\n')}
          </plain>
          <instances>
${sheetInstancesXml}
          </instances>
          <nets>
${sheetNetsXml}
          </nets>
        </sheet>`;
    })
    .join('\n');

  const projectClasses = getProjectNetClasses(project);
  const classMatrix = project.classClearanceMatrix || {};
  const serializeClassTag = (c: EagleNetClass) => {
    const clrLines: string[] = [`          <clearance class="${c.id}" value="${fmt(c.clearanceMm)}"/>`];
    for (const other of projectClasses) {
      if (other.id <= c.id) continue;
      const key = `${c.id}:${other.id}`;
      const val = classMatrix[key];
      if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
        clrLines.push(`          <clearance class="${other.id}" value="${fmt(val)}"/>`);
      }
    }
    if (c.padTransition) clrLines.push(`          <!--${PAD_TRANSITION_COMMENT}${JSON.stringify(parsePadTransition(c.padTransition))}-->`);
    return `        <class number="${c.id}" name="${esc(c.name)}" width="${fmt(c.widthMm)}" drill="${fmt(c.viaDrillMm)}">\n${clrLines.join('\n')}\n        </class>`;
  };
  const classesXml = projectClasses.map(serializeClassTag).join('\n');

  return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE eagle SYSTEM "eagle.dtd">
<eagle version="${esc(project.eagleVersion || '9.6.2')}">
  <drawing>
    <settings>
      <setting alwaysvectorfont="no"/>
      <setting verticaltext="up"/>
    </settings>
    <grid distance="${fmt(schematic.grid.distance)}" unitdist="mm" unit="${schematic.grid.unit}" style="${schematic.grid.style}" multiple="${schematic.grid.multiple}" display="${schematic.grid.display ? 'yes' : 'no'}" altdistance="${fmt(schematic.grid.altDistance)}" altunitdist="mm" altunit="${schematic.grid.unit}"/>
    <schematic xreflabel="%F%N/%S.%C%R" xrefpart="/%S.%C%R">
      <libraries>
${embeddedLibs}
      </libraries>
      <classes>
${classesXml}
      </classes>
      <parts>
${partsXml}
      </parts>
      <sheets>
${sheetsXml}
      </sheets>
    </schematic>
  </drawing>
</eagle>
`;
}

export function serializeBoardToXml(project: EagleProject, libraries: EagleLibrary[]): string {
  const { board } = project;
  const usedLibNamesLower = new Set(board.elements.map((e) => e.library.replace(/\.lbr$/i, '').toLowerCase()));
  const mergedByLibName = new Map<string, EagleLibrary>();
  const orderedLibs = [
    ...libraries.filter((l) => l.builtIn),
    ...libraries.filter((l) => !l.builtIn),
  ];
  for (const lib of orderedLibs) {
    const baseName = lib.name.replace(/\.lbr$/i, '');
    const key = baseName.toLowerCase();
    if (!usedLibNamesLower.has(key)) continue;
    const prev = mergedByLibName.get(key);
    mergedByLibName.set(key, {
      ...lib,
      name: baseName,
      packages: { ...(prev?.packages || {}), ...lib.packages },
    });
  }
  const embeddedLibs = Array.from(mergedByLibName.values())
    .map((lib) => {
      const pkgs = Object.values(lib.packages).map((p) => serializePackageXml(p, true)).join('\n');
      return `<library name="${esc(lib.name)}"><packages>\n${pkgs}\n</packages></library>`;
    })
    .join('\n');

  const plainWiresXml = board.plainWires
    .map(
      (w) =>
        `        <wire x1="${fmt(w.x1)}" y1="${fmt(w.y1)}" x2="${fmt(w.x2)}" y2="${fmt(w.y2)}" width="${fmt(w.width)}" layer="${w.layer}"${w.curve ? ` curve="${fmt(w.curve)}"` : ''}/>`
    )
    .join('\n');
  const plainRectsXml = (board.plainRects || [])
    .map(
      (r) =>
        `        <rectangle x1="${fmt(r.x1)}" y1="${fmt(r.y1)}" x2="${fmt(r.x2)}" y2="${fmt(r.y2)}" layer="${r.layer}"${r.rot ? ` rot="R${Math.round(r.rot)}"` : ''}/>`
    )
    .join('\n');
  const plainCirclesXml = (board.plainCircles || [])
    .map(
      (c) =>
        `        <circle x="${fmt(c.x)}" y="${fmt(c.y)}" radius="${fmt(c.radius)}" width="${fmt(c.width)}" layer="${c.layer}"/>`
    )
    .join('\n');
  const plainPolygonsXml = (board.plainPolygons || [])
    .map((p) => {
      const verts = p.vertices.map((v) => `          <vertex x="${fmt(v.x)}" y="${fmt(v.y)}"/>`).join('\n');
      const routing = p.routingRules ? `\n          <!--${ROUTING_RULES_COMMENT}${JSON.stringify(parseRoutingRegionRules(p.routingRules))}-->` : '';
      return `        <polygon width="${fmt(p.width)}" layer="${p.layer}">${routing}\n${verts}\n        </polygon>`;
    })
    .join('\n');
  const plainTextsXml = board.plainTexts
    .map(
      (t) =>
        `        <text x="${fmt(t.x)}" y="${fmt(t.y)}" size="${fmt(t.size)}" layer="${t.layer}"${t.rot || t.mirrored ? ` rot="${formatRot(t.rot || 0, t.mirrored)}"` : ''}>${esc(t.value)}</text>`
    )
    .join('\n');
  const holesXml = board.holes
    .map((h) => `        <hole x="${fmt(h.x)}" y="${fmt(h.y)}" drill="${fmt(h.drill)}"/>`)
    .join('\n');

  const elementsXml = board.elements
    .map((el) => {
      const smashedAttr = el.smashed ? ' smashed="yes"' : '';
      const lockedAttr = el.locked ? ' locked="yes"' : '';
      const attrs = el.smashed && el.attributes && el.attributes.length > 0 ? el.attributes : [];
      if (attrs.length === 0) {
        return `        <element name="${esc(el.name)}" library="${esc(el.library)}" package="${esc(el.packageName)}" value="${esc(el.value)}" x="${fmt(el.x)}" y="${fmt(el.y)}"${lockedAttr}${smashedAttr} rot="${formatRot(el.rot, el.mirrored)}"/>`;
      }
      const attrsXml = attrs
        .map(
          (a) =>
            `          <attribute name="${esc(a.name)}" x="${fmt(a.x)}" y="${fmt(a.y)}" size="${fmt(a.size)}" layer="${a.layer}" rot="${formatRot(a.rot || 0, a.mirrored)}"${a.display === 'off' ? ' display="off"' : ''}/>`
        )
        .join('\n');
      return `        <element name="${esc(el.name)}" library="${esc(el.library)}" package="${esc(el.packageName)}" value="${esc(el.value)}" x="${fmt(el.x)}" y="${fmt(el.y)}"${lockedAttr}${smashedAttr} rot="${formatRot(el.rot, el.mirrored)}">\n${attrsXml}\n        </element>`;
    })
    .join('\n');

  const signalsXml = board.signals
    .map((sig) => {
      const refs = sig.contactrefs
        .map((c) => `          <contactref element="${esc(c.element)}" pad="${esc(c.pad)}"/>`)
        .join('\n');
      const wires = sig.wires
        .map(
          (w) =>
            `          <wire x1="${fmt(w.x1)}" y1="${fmt(w.y1)}" x2="${fmt(w.x2)}" y2="${fmt(w.y2)}" width="${fmt(w.width)}" layer="${w.layer}"${w.curve && Math.abs(w.curve) > 0.05 ? ` curve="${fmt(w.curve)}"` : ''}/>`
        )
        .join('\n');
      const vias = sig.vias
        .map(
          (v) =>
            `          <via x="${fmt(v.x)}" y="${fmt(v.y)}" extent="${esc(v.extent)}" drill="${fmt(v.drill)}" diameter="${fmt(v.diameter)}"${v.shape && v.shape !== 'round' ? ` shape="${v.shape}"` : ''}/>`
        )
        .join('\n');
      const polys = sig.polygons
        .map((p) => {
          const verts = p.vertices.map((v) => `            <vertex x="${fmt(v.x)}" y="${fmt(v.y)}"/>`).join('\n');
          const pourAttr = p.pour && p.pour !== 'solid' ? ` pour="${p.pour}"` : '';
          const spacingAttr = p.spacing ? ` spacing="${fmt(p.spacing)}"` : '';
          const thermalsAttr = p.thermals === false ? ' thermals="no"' : '';
          const orphansAttr = p.orphans ? ' orphans="yes"' : '';
          const rankAttr = p.rank && p.rank > 1 ? ` rank="${p.rank}"` : '';
          return `          <polygon width="${fmt(p.width)}" layer="${p.layer}" isolate="${fmt(p.isolate)}"${pourAttr}${spacingAttr}${thermalsAttr}${orphansAttr}${rankAttr}>\n${verts}\n          </polygon>`;
        })
        .join('\n');
      const overrideClass = project.netRuleOverrides?.[sig.name]?.netClassId;
      const schClass = project.schematic.nets.find((n) => n.name === sig.name)?.netClass;
      const sigClassId = overrideClass ?? schClass ?? sig.netClass ?? 0;
      const classAttr = sigClassId > 0 ? ` class="${sigClassId}"` : '';
      return `        <signal name="${esc(sig.name)}"${classAttr}>\n${[refs, wires, vias, polys].filter(Boolean).join('\n')}\n        </signal>`;
    })
    .join('\n');

  const projectClasses = getProjectNetClasses(project);
  const classMatrix = project.classClearanceMatrix || {};
  const classesXml = projectClasses
    .map((c) => {
      const clrLines: string[] = [`          <clearance class="${c.id}" value="${fmt(c.clearanceMm)}"/>`];
      for (const other of projectClasses) {
        if (other.id <= c.id) continue;
        const key = `${c.id}:${other.id}`;
        const val = classMatrix[key];
        if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
          clrLines.push(`          <clearance class="${other.id}" value="${fmt(val)}"/>`);
        }
      }
      if (c.padTransition) clrLines.push(`          <!--${PAD_TRANSITION_COMMENT}${JSON.stringify(parsePadTransition(c.padTransition))}-->`);
      return `        <class number="${c.id}" name="${esc(c.name)}" width="${fmt(c.widthMm)}" drill="${fmt(c.viaDrillMm)}">\n${clrLines.join('\n')}\n        </class>`;
    })
    .join('\n');

  const designRuleDescriptions = Object.entries(board.drc.eagleParams || {})
    .filter(([name]) => /^description\[[a-z]{2}\]$/i.test(name))
    .map(([name, value]) => `        <description language="${esc(name.slice(12, -1))}">${esc(value.replace(/\\n/g, '\n'))}</description>`)
    .join('\n');
  const designRuleParams = serializeEagleDruFile(board.drc)
    .split('\n')
    .map((line) => {
      const separator = line.indexOf('=');
      if (separator < 1) return '';
      const name = line.slice(0, separator).trim();
      if (name.startsWith('description')) return '';
      return `        <param name="${esc(name)}" value="${esc(line.slice(separator + 1).trim())}"/>`;
    })
    .filter(Boolean)
    .join('\n');

  return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE eagle SYSTEM "eagle.dtd">
<eagle version="${esc(project.eagleVersion || '9.6.2')}">
  <drawing>
    <settings>
      <setting alwaysvectorfont="no"/>
      <setting verticaltext="up"/>
    </settings>
    <grid distance="${fmt(board.grid.distance)}" unitdist="mm" unit="${board.grid.unit}" style="${board.grid.style}" multiple="${board.grid.multiple}" display="${board.grid.display ? 'yes' : 'no'}" altdistance="${fmt(board.grid.altDistance)}" altunitdist="mm" altunit="${board.grid.unit}"/>
    <board>
      <plain>
${[plainWiresXml, plainRectsXml, plainCirclesXml, plainPolygonsXml, plainTextsXml, holesXml].filter(Boolean).join('\n')}
      </plain>
      <libraries>
${embeddedLibs}
      </libraries>
      <classes>
${classesXml}
      </classes>
      <designrules name="${esc(board.drc.druName || 'default')}">
${designRuleDescriptions}
${designRuleParams}
      </designrules>
      <elements>
${elementsXml}
      </elements>
      <signals>
${signalsXml}
      </signals>
    </board>
  </drawing>
</eagle>
`;
}

export function serializeProjectEpf(project: EagleProject): string {
  return `[Eagle]
Version="09 06 02"
Platform="Web"
Serial="EAGLE-CLOUD-EDA"
Globals="Globals"
Desktop="Desktop"

[Globals]
AutoSaveProject=1
UsedLibrary="rcl.lbr;esp32-modern.lbr;usb-c.lbr;power-regulators.lbr;sensors.lbr;led-smd.lbr;connectors.lbr"

[Desktop]
ProjectName="${project.name}"
Description="${project.description}"
`;
}

function calcEagleRestringViaDia(
  drillMm: number,
  rvViaOuter = 0.25,
  rlMinViaOuterMm = 0.2032,
  rlMaxViaOuterMm = 0.508
): number {
  const annular = Math.min(rlMaxViaOuterMm, Math.max(rlMinViaOuterMm, drillMm * rvViaOuter));
  return Number((drillMm + 2 * annular).toFixed(4));
}

function parseEagleBoardDesignRules(brdEl: Element): {
  drc: NonNullable<EagleBoard['drc']>;
  rvViaOuter: number;
  rlMinViaOuterMm: number;
  rlMaxViaOuterMm: number;
} {
  const drEl = brdEl.querySelector('designrules');
  const rawParams: Record<string, string> = {};
  if (drEl) {
    drEl.querySelectorAll('description').forEach((description) => {
      const language = description.getAttribute('language');
      if (language && description.textContent !== null) {
        rawParams[`description[${language}]`] = description.textContent.replace(/\r?\n/g, '\\n');
      }
    });
    drEl.querySelectorAll('param').forEach((p) => {
      const k = p.getAttribute('name');
      const v = p.getAttribute('value');
      if (k && v !== null) rawParams[k] = v;
    });
  }

  const hasDr = Object.keys(rawParams).length > 0;
  const fallbackClr = hasDr ? 0.1524 : 0.2;
  const mdWireWire = parseDruLengthToMm(rawParams['mdWireWire'], fallbackClr);
  const mdWirePad = parseDruLengthToMm(rawParams['mdWirePad'], mdWireWire);
  const mdWireVia = parseDruLengthToMm(rawParams['mdWireVia'], mdWireWire);
  const mdPadPad = parseDruLengthToMm(rawParams['mdPadPad'], mdWirePad);
  const mdPadVia = parseDruLengthToMm(rawParams['mdPadVia'], mdWireVia);
  const mdViaVia = parseDruLengthToMm(rawParams['mdViaVia'], mdWireVia);
  const mdSmdPad = parseDruLengthToMm(rawParams['mdSmdPad'], mdWirePad);
  const mdSmdVia = parseDruLengthToMm(rawParams['mdSmdVia'], mdWireVia);
  const mdSmdSmd = parseDruLengthToMm(rawParams['mdSmdSmd'], mdWireWire);
  const mdDrill = parseDruLengthToMm(rawParams['mdDrill'], Math.max(0.2, mdWirePad));
  const mdViaViaSameLayer = parseDruLengthToMm(rawParams['mdViaViaSameLayer'], mdViaVia);

  const clrValues = [
    mdWireWire,
    mdWirePad,
    mdWireVia,
    mdPadPad,
    mdPadVia,
    mdViaVia,
    mdSmdPad,
    mdSmdVia,
    mdSmdSmd,
  ].filter((v) => v > 0);
  const minClearanceMm = clrValues.length > 0 ? Number(Math.min(...clrValues).toFixed(4)) : fallbackClr;
  const minTraceWidthMm = parseDruLengthToMm(rawParams['msWidth'], 0.15);
  const minDrillMm = parseDruLengthToMm(rawParams['msDrill'], 0.3);
  const boardEdgeClearanceMm = parseDruLengthToMm(rawParams['mdCopperDimension'], 0.5);
  const rvViaOuterRaw = parseFloat(rawParams['rvViaOuter'] || '0.25');
  const rvViaOuter = Number.isFinite(rvViaOuterRaw) && rvViaOuterRaw > 0 ? rvViaOuterRaw : 0.25;
  const rlMinViaOuterMm = parseDruLengthToMm(rawParams['rlMinViaOuter'], 0.2032);
  const rlMaxViaOuterMm = parseDruLengthToMm(rawParams['rlMaxViaOuter'], 0.508);
  const annularRingMm = parseDruLengthToMm(rawParams['rlMinViaOuter'] || rawParams['rlMinPadTop'], 0.2);
  const layerSetup = rawParams['layerSetup'] || '(1*16)';
  // Validate layerSetup parses cleanly
  parseLayerSetupLayers(layerSetup);

  const druName = drEl?.getAttribute('name') || undefined;

  return {
    drc: {
      minClearanceMm,
      minTraceWidthMm,
      minDrillMm,
      boardEdgeClearanceMm,
      annularRingMm,
      layerSetup,
      ...(hasDr ? { eagleParams: rawParams } : {}),
      ...(druName ? { druName } : {}),
      ...(hasDr
        ? {
            clearanceMatrix: {
              wireWireMm: mdWireWire,
              wirePadMm: mdWirePad,
              wireViaMm: mdWireVia,
              padPadMm: mdPadPad,
              padViaMm: mdPadVia,
              viaViaMm: mdViaVia,
              smdWireMm: mdWirePad,
              smdPadMm: mdSmdPad,
              smdViaMm: mdSmdVia,
              smdSmdMm: mdSmdSmd,
              drillClearanceMm: mdDrill,
              sameSignalViaViaMm: mdViaViaSameLayer,
            },
          }
        : {}),
    },
    rvViaOuter,
    rlMinViaOuterMm,
    rlMaxViaOuterMm,
  };
}

function parseEagleClasses(
  container: Element,
  restring?: { rvViaOuter: number; rlMinViaOuterMm: number; rlMaxViaOuterMm: number }
): {
  netClasses: EagleNetClass[];
  classClearanceMatrix: Record<string, number>;
} {
  const out: EagleNetClass[] = [];
  const matrix: Record<string, number> = {};
  container.querySelectorAll('classes > class').forEach((cEl) => {
    const rawId = parseInt(cEl.getAttribute('number') || '0', 10);
    const id = Number.isFinite(rawId) ? rawId : out.length;
    const name = cEl.getAttribute('name') || (id === 0 ? 'default' : `Class${id}`);
    const widthMm = Math.max(0, parseFloat(cEl.getAttribute('width') || '0') || 0);
    const viaDrillMm = Math.max(0, parseFloat(cEl.getAttribute('drill') || '0') || 0);
    let selfClearanceMm = 0;
    cEl.querySelectorAll('clearance').forEach((clrEl) => {
      const otherId = parseInt(clrEl.getAttribute('class') || `${id}`, 10);
      const val = parseFloat(clrEl.getAttribute('value') || '0');
      if (Number.isFinite(otherId) && Number.isFinite(val) && val > 0) {
        if (otherId === id) {
          selfClearanceMm = val;
        } else {
          const key = `${Math.min(id, otherId)}:${Math.max(id, otherId)}`;
          matrix[key] = Math.max(matrix[key] || 0, val);
        }
      }
    });
    const clearanceMm = selfClearanceMm;
    const viaDiameterMm = viaDrillMm > 0 ? calcEagleRestringViaDia(
      viaDrillMm,
      restring?.rvViaOuter ?? 0.25,
      restring?.rlMinViaOuterMm ?? 0.2032,
      restring?.rlMaxViaOuterMm ?? 0.508
    ) : 0;
    const transitionComment = Array.from(cEl.childNodes).find(node => node.nodeType === 8 && node.textContent?.startsWith(PAD_TRANSITION_COMMENT));
    const padTransition = transitionComment ? parsePadTransition(JSON.parse(transitionComment.textContent!.slice(PAD_TRANSITION_COMMENT.length))) : undefined;
    out.push({
      id,
      name,
      ...(padTransition ? { padTransition } : {}),
      widthMm,
      clearanceMm,
      viaDrillMm,
      viaDiameterMm,
      allowedLayers: 'both',
      noRightAngles: false,
      highSpeed: false,
      lengthToleranceMm: 0.5,
    });
  });
  return { netClasses: out, classClearanceMatrix: matrix };
}

export function parseSchematicXml(xml: string): {
  schematic: EagleSchematic;
  embeddedLibraries: EagleLibrary[];
  netClasses?: EagleNetClass[];
  classClearanceMatrix?: Record<string, number>;
} {
  const doc = parseXmlDocument(xml);
  const schEl = doc.querySelector('schematic');
  if (!schEl) {
    throw new Error('Neplatný EAGLE .sch soubor: chybí element <schematic>.');
  }

  const gridEl = doc.querySelector('drawing > grid');
  const gridUnit = (gridEl?.getAttribute('unit') as GridUnit) || 'mm';
  const rawDist = parseFloat(gridEl?.getAttribute('distance') || '2.54');
  const rawAltDist = parseFloat(gridEl?.getAttribute('altdistance') || '1.27');
  const grid = {
    distance: gridUnitToMm(rawDist, gridEl?.getAttribute('unitdist') || 'mm'),
    unit: (['mm', 'inch', 'mil'].includes(gridUnit) ? gridUnit : 'mm') as GridUnit,
    display: gridEl?.getAttribute('display') !== 'no',
    style: (gridEl?.getAttribute('style') === 'dots' ? 'dots' : 'lines') as 'lines' | 'dots',
    multiple: parseInt(gridEl?.getAttribute('multiple') || '1', 10),
    altDistance: gridUnitToMm(rawAltDist, gridEl?.getAttribute('altunitdist') || gridEl?.getAttribute('unitdist') || 'mm'),
  };

  const embeddedLibraries: EagleLibrary[] = [];
  schEl.querySelectorAll('libraries > library').forEach((libNode) => {
    try {
      embeddedLibraries.push(parseEmbeddedLibrary(libNode));
    } catch {
      // ignore malformed embedded lib
    }
  });

  const parts: EaglePart[] = Array.from(schEl.querySelectorAll('parts > part')).map((p) => {
    let attachments: EaglePart['attachments'];
    const attNode = p.querySelector('attribute[name="EAGLE_ATTACHMENTS_JSON"]');
    const rawJson = attNode?.getAttribute('value');
    if (rawJson) {
      try {
        const parsed = JSON.parse(rawJson);
        if (Array.isArray(parsed) && parsed.length > 0) {
          attachments = parsed;
        }
      } catch {
        // ignore invalid attachment payload
      }
    }
    return {
      name: p.getAttribute('name') || 'U?',
      library: embeddedLibraryName(p.getAttribute('library') || 'rcl', p.getAttribute('library_urn')),
      deviceset: p.getAttribute('deviceset') || '',
      device: p.getAttribute('device') || '',
      value: p.getAttribute('value') || p.getAttribute('deviceset') || '',
      ...(attachments ? { attachments } : {}),
    };
  });

  const rawSheetNodes = Array.from(schEl.querySelectorAll('sheets > sheet'));
  const sheetNodes = rawSheetNodes.length > 0 ? rawSheetNodes : [schEl];

  const sheets: NonNullable<EagleSchematic['sheets']> = [];
  const instances: EagleSchematic['instances'] = [];
  const plainWires: EagleWire[] = [];
  const plainTexts: EagleSchematic['plainTexts'] = [];
  const netByName = new Map<string, EagleNet>();

  let instCounter = 0;
  let pwCounter = 0;
  let ptCounter = 0;
  let segCounter = 0;

  sheetNodes.forEach((sheetEl, sheetIdx) => {
    const sheetNum = sheetIdx + 1;
    const rawDesc = sheetEl.querySelector(':scope > description')?.textContent?.trim();
    const cleanedDesc = cleanEagleDescription(rawDesc, `Sheet ${sheetNum}`);
    const grpMatch = cleanedDesc.match(/^\[([^\]]{1,40})\]\s*(.+)$/);
    sheets.push({
      number: sheetNum,
      description: grpMatch ? grpMatch[2].trim() : cleanedDesc,
      ...(grpMatch ? { group: grpMatch[1].trim() } : {}),
    });

    sheetEl.querySelectorAll('instances > instance').forEach((inst) => {
      const { rot, mirrored } = parseRot(inst.getAttribute('rot'));
      const partName = inst.getAttribute('part') || '';
      const gateName = inst.getAttribute('gate') || 'G$1';
      instances.push({
        id: `inst_s${sheetNum}_${instCounter++}_${partName}_${gateName}`,
        part: partName,
        gate: gateName,
        x: parseFloat(inst.getAttribute('x') || '0'),
        y: parseFloat(inst.getAttribute('y') || '0'),
        rot,
        mirrored,
        sheet: sheetNum,
      });
    });

    sheetEl.querySelectorAll('plain > wire').forEach((w) => {
      const curveAttr = w.getAttribute('curve');
      const curve = curveAttr ? parseFloat(curveAttr) : undefined;
      plainWires.push({
        id: `spw_s${sheetNum}_${pwCounter++}`,
        x1: parseFloat(w.getAttribute('x1') || '0'),
        y1: parseFloat(w.getAttribute('y1') || '0'),
        x2: parseFloat(w.getAttribute('x2') || '0'),
        y2: parseFloat(w.getAttribute('y2') || '0'),
        width: parseFloat(w.getAttribute('width') || '0.1524'),
        layer: parseInt(w.getAttribute('layer') || '94', 10),
        curve: curve && Number.isFinite(curve) ? curve : undefined,
        sheet: sheetNum,
      });
    });

    sheetEl.querySelectorAll('plain > text').forEach((t) => {
      const { rot, mirrored } = parseRot(t.getAttribute('rot'));
      plainTexts.push({
        id: `spt_s${sheetNum}_${ptCounter++}`,
        x: parseFloat(t.getAttribute('x') || '0'),
        y: parseFloat(t.getAttribute('y') || '0'),
        size: parseFloat(t.getAttribute('size') || '1.778'),
        layer: parseInt(t.getAttribute('layer') || '94', 10),
        value: t.textContent || '',
        rot: rot || undefined,
        mirrored: mirrored || undefined,
        sheet: sheetNum,
      });
    });

    sheetEl.querySelectorAll('nets > net').forEach((netEl, nIdx) => {
      const netName = netEl.getAttribute('name') || `N$${nIdx + 1}`;
      const netClass = parseInt(netEl.getAttribute('class') || '0', 10);
      let existingNet = netByName.get(netName);
      if (!existingNet) {
        existingNet = {
          name: netName,
          netClass,
          segments: [],
        };
        netByName.set(netName, existingNet);
      }

      netEl.querySelectorAll('segment').forEach((segEl) => {
        const sId = segCounter++;
        existingNet!.segments.push({
          id: `seg_s${sheetNum}_${sId}`,
          sheet: sheetNum,
          pinrefs: Array.from(segEl.querySelectorAll('pinref')).map((pr) => ({
            part: pr.getAttribute('part') || '',
            gate: pr.getAttribute('gate') || 'G$1',
            pin: pr.getAttribute('pin') || '',
          })),
          wires: Array.from(segEl.querySelectorAll('wire')).map((w, wIdx) => ({
            id: `nw_s${sheetNum}_${sId}_${wIdx}`,
            x1: parseFloat(w.getAttribute('x1') || '0'),
            y1: parseFloat(w.getAttribute('y1') || '0'),
            x2: parseFloat(w.getAttribute('x2') || '0'),
            y2: parseFloat(w.getAttribute('y2') || '0'),
            width: parseFloat(w.getAttribute('width') || '0.1524'),
            layer: parseInt(w.getAttribute('layer') || '91', 10),
            sheet: sheetNum,
          })),
          junctions: Array.from(segEl.querySelectorAll('junction')).map((j, jIdx) => ({
            id: `j_s${sheetNum}_${sId}_${jIdx}`,
            x: parseFloat(j.getAttribute('x') || '0'),
            y: parseFloat(j.getAttribute('y') || '0'),
          })),
          labels: Array.from(segEl.querySelectorAll('label')).map((l, lIdx) => ({
            id: `lbl_s${sheetNum}_${sId}_${lIdx}`,
            x: parseFloat(l.getAttribute('x') || '0'),
            y: parseFloat(l.getAttribute('y') || '0'),
            size: parseFloat(l.getAttribute('size') || '1.27'),
            layer: parseInt(l.getAttribute('layer') || '95', 10),
            rot: parseRot(l.getAttribute('rot')).rot || undefined,
            xref: l.getAttribute('xref') === 'yes',
          })),
        });
      });
    });
  });

  const nets: EagleNet[] = Array.from(netByName.values());
  const { netClasses: parsedClasses, classClearanceMatrix } = parseEagleClasses(schEl);

  return {
    schematic: { grid, sheets, parts, instances, nets, plainWires, plainTexts },
    embeddedLibraries,
    netClasses: parsedClasses.length > 0 ? parsedClasses : undefined,
    classClearanceMatrix: Object.keys(classClearanceMatrix).length > 0 ? classClearanceMatrix : undefined,
  };
}

export function parseBoardXml(xml: string): {
  board: EagleBoard;
  embeddedLibraries: EagleLibrary[];
  netClasses?: EagleNetClass[];
  classClearanceMatrix?: Record<string, number>;
} {
  const doc = parseXmlDocument(xml);
  const brdEl = doc.querySelector('board');
  if (!brdEl) {
    throw new Error('Neplatný EAGLE .brd soubor: chybí element <board>.');
  }

  const gridEl = doc.querySelector('drawing > grid');
  const gridUnit = (gridEl?.getAttribute('unit') as GridUnit) || 'mm';
  const rawDist = parseFloat(gridEl?.getAttribute('distance') || '1.27');
  const rawAltDist = parseFloat(gridEl?.getAttribute('altdistance') || '0.254');
  const grid = {
    distance: gridUnitToMm(rawDist, gridEl?.getAttribute('unitdist') || 'mm'),
    unit: (['mm', 'inch', 'mil'].includes(gridUnit) ? gridUnit : 'mm') as GridUnit,
    display: gridEl?.getAttribute('display') !== 'no',
    style: (gridEl?.getAttribute('style') === 'dots' ? 'dots' : 'lines') as 'lines' | 'dots',
    multiple: parseInt(gridEl?.getAttribute('multiple') || '1', 10),
    altDistance: gridUnitToMm(rawAltDist, gridEl?.getAttribute('altunitdist') || gridEl?.getAttribute('unitdist') || 'mm'),
  };

  const embeddedLibraries: EagleLibrary[] = [];
  brdEl.querySelectorAll('libraries > library').forEach((libNode) => {
    try {
      embeddedLibraries.push(parseEmbeddedLibrary(libNode));
    } catch {
      // ignore
    }
  });

  const plainWires: EagleWire[] = Array.from(brdEl.querySelectorAll('plain > wire')).map((w, idx) => {
    const curveAttr = w.getAttribute('curve');
    const curve = curveAttr ? parseFloat(curveAttr) : undefined;
    return {
      id: `bpw_${idx}`,
      x1: parseFloat(w.getAttribute('x1') || '0'),
      y1: parseFloat(w.getAttribute('y1') || '0'),
      x2: parseFloat(w.getAttribute('x2') || '0'),
      y2: parseFloat(w.getAttribute('y2') || '0'),
      width: parseFloat(w.getAttribute('width') || '0.15'),
      layer: parseInt(w.getAttribute('layer') || '20', 10),
      curve: curve && Number.isFinite(curve) ? curve : undefined,
    };
  });

  const dimWires = plainWires.filter((w) => w.layer === 20);
  let maxX = 60;
  let maxY = 40;
  if (dimWires.length > 0) {
    maxX = Math.max(...dimWires.flatMap((w) => [w.x1, w.x2]), 20);
    maxY = Math.max(...dimWires.flatMap((w) => [w.y1, w.y2]), 20);
  }

  const plainRects: EagleRect[] = Array.from(brdEl.querySelectorAll('plain > rectangle')).map((r, idx) => {
    const rRot = parseRot(r.getAttribute('rot'));
    return {
      id: `bpr_${idx}`,
      x1: parseFloat(r.getAttribute('x1') || '0'),
      y1: parseFloat(r.getAttribute('y1') || '0'),
      x2: parseFloat(r.getAttribute('x2') || '0'),
      y2: parseFloat(r.getAttribute('y2') || '0'),
      layer: parseInt(r.getAttribute('layer') || '41', 10),
      rot: rRot.rot || undefined,
    };
  });

  const plainCircles: EagleCircle[] = Array.from(brdEl.querySelectorAll('plain > circle')).map((c, idx) => ({
    id: `bpc_${idx}`,
    x: parseFloat(c.getAttribute('x') || '0'),
    y: parseFloat(c.getAttribute('y') || '0'),
    radius: parseFloat(c.getAttribute('radius') || '1'),
    width: parseFloat(c.getAttribute('width') || '0.15'),
    layer: parseInt(c.getAttribute('layer') || '21', 10),
  }));

  const plainPolygons: EaglePolygon[] = Array.from(brdEl.querySelectorAll('plain > polygon')).map((p, idx) => ({
    id: `bpp_${idx}`,
    layer: parseInt(p.getAttribute('layer') || '41', 10),
    width: parseFloat(p.getAttribute('width') || '0.2'),
    isolate: parseFloat(p.getAttribute('isolate') || '0'),
    ...(() => {
      const comment = Array.from(p.childNodes).find(node => node.nodeType === 8 && node.textContent?.startsWith(ROUTING_RULES_COMMENT));
      return comment ? { routingRules: parseRoutingRegionRules(JSON.parse(comment.textContent!.slice(ROUTING_RULES_COMMENT.length))) } : {};
    })(),
    vertices: Array.from(p.querySelectorAll('vertex')).map((v) => ({
      x: parseFloat(v.getAttribute('x') || '0'),
      y: parseFloat(v.getAttribute('y') || '0'),
    })),
  }));

  const plainTexts = Array.from(brdEl.querySelectorAll('plain > text')).map((t, idx) => {
    const { rot, mirrored } = parseRot(t.getAttribute('rot'));
    return {
      id: `bpt_${idx}`,
      x: parseFloat(t.getAttribute('x') || '0'),
      y: parseFloat(t.getAttribute('y') || '0'),
      size: parseFloat(t.getAttribute('size') || '1.2'),
      layer: parseInt(t.getAttribute('layer') || '21', 10),
      value: t.textContent || '',
      rot,
      mirrored,
    };
  });

  const holes = Array.from(brdEl.querySelectorAll('plain > hole')).map((h, idx) => ({
    id: `bh_${idx}`,
    x: parseFloat(h.getAttribute('x') || '0'),
    y: parseFloat(h.getAttribute('y') || '0'),
    drill: parseFloat(h.getAttribute('drill') || '3.2'),
  }));

  const elements: EagleElement[] = Array.from(brdEl.querySelectorAll('elements > element')).map((el, idx) => {
    const { rot, mirrored } = parseRot(el.getAttribute('rot'));
    const smashed = el.getAttribute('smashed') === 'yes';
    const locked = el.getAttribute('locked') === 'yes';
    const attrNodes = Array.from(el.querySelectorAll(':scope > attribute'));
    const attributes =
      attrNodes.length > 0
        ? attrNodes.map((a) => {
            const aRot = parseRot(a.getAttribute('rot'));
            return {
              name: a.getAttribute('name') || 'NAME',
              x: parseFloat(a.getAttribute('x') || el.getAttribute('x') || '0'),
              y: parseFloat(a.getAttribute('y') || el.getAttribute('y') || '0'),
              size: parseFloat(a.getAttribute('size') || '1.0'),
              layer: parseInt(a.getAttribute('layer') || (mirrored ? '26' : '25'), 10),
              rot: aRot.rot,
              mirrored: aRot.mirrored,
              display: (a.getAttribute('display') === 'off' ? 'off' : 'value') as 'value' | 'off',
            };
          })
        : undefined;
    return {
      id: `el_${idx}_${el.getAttribute('name') || idx}`,
      name: el.getAttribute('name') || `E${idx + 1}`,
      library: embeddedLibraryName(el.getAttribute('library') || 'rcl', el.getAttribute('library_urn')),
      packageName: el.getAttribute('package') || 'R0603',
      value: el.getAttribute('value') || '',
      x: parseFloat(el.getAttribute('x') || '0'),
      y: parseFloat(el.getAttribute('y') || '0'),
      rot,
      mirrored,
      locked: locked || undefined,
      smashed: smashed || undefined,
      attributes,
    };
  });

  const { drc: parsedDrc, rvViaOuter, rlMinViaOuterMm, rlMaxViaOuterMm } = parseEagleBoardDesignRules(brdEl);

  const signals: EagleSignal[] = Array.from(brdEl.querySelectorAll('signals > signal')).map((sigEl, sIdx) => {
    const rawClassAttr = sigEl.getAttribute('class');
    const parsedClass = rawClassAttr !== null ? parseInt(rawClassAttr, 10) : NaN;
    return {
      name: sigEl.getAttribute('name') || `N$${sIdx + 1}`,
      ...(Number.isFinite(parsedClass) && parsedClass > 0 ? { netClass: parsedClass } : {}),
      contactrefs: Array.from(sigEl.querySelectorAll('contactref')).map((c) => ({
        element: c.getAttribute('element') || '',
        pad: c.getAttribute('pad') || '',
      })),
      // Filter out EAGLE layer 19 (Unrouted airwire stubs) — only real copper traces belong in sig.wires!
      wires: Array.from(sigEl.querySelectorAll('wire'))
        .map((w, wIdx) => {
          const curveAttr = w.getAttribute('curve');
          const curve = curveAttr ? parseFloat(curveAttr) : undefined;
          return {
            id: `sw_${sIdx}_${wIdx}`,
            x1: parseFloat(w.getAttribute('x1') || '0'),
            y1: parseFloat(w.getAttribute('y1') || '0'),
            x2: parseFloat(w.getAttribute('x2') || '0'),
            y2: parseFloat(w.getAttribute('y2') || '0'),
            width: parseFloat(w.getAttribute('width') || '0.3048'),
            layer: parseInt(w.getAttribute('layer') || '1', 10),
            curve: curve && Number.isFinite(curve) ? curve : undefined,
          };
        })
        .filter((w) => w.layer !== 19),
      vias: Array.from(sigEl.querySelectorAll('via')).map((v, vIdx) => {
        const rawShape = v.getAttribute('shape');
        const shape = rawShape === 'octagon' || rawShape === 'square' ? rawShape : 'round';
        const drill = parseFloat(v.getAttribute('drill') || '0.35');
        const diamAttr = v.getAttribute('diameter');
        const diameter =
          diamAttr && diamAttr !== 'auto'
            ? parseFloat(diamAttr)
            : calcEagleRestringViaDia(drill, rvViaOuter, rlMinViaOuterMm, rlMaxViaOuterMm);
        return {
          id: `via_${sIdx}_${vIdx}`,
          x: parseFloat(v.getAttribute('x') || '0'),
          y: parseFloat(v.getAttribute('y') || '0'),
          drill,
          diameter:
            Number.isFinite(diameter) && diameter > 0
              ? diameter
              : calcEagleRestringViaDia(drill, rvViaOuter, rlMinViaOuterMm, rlMaxViaOuterMm),
          extent: v.getAttribute('extent') || '1-16',
          shape,
        };
      }),
      polygons: Array.from(sigEl.querySelectorAll('polygon')).map((p, pIdx) => {
        const pourAttr = p.getAttribute('pour');
        const pour = pourAttr === 'hatch' || pourAttr === 'cutout' ? pourAttr : 'solid';
        const spacingAttr = p.getAttribute('spacing');
        const rankAttr = p.getAttribute('rank');
        return {
          id: `poly_${sIdx}_${pIdx}`,
          layer: parseInt(p.getAttribute('layer') || '16', 10),
          width: parseFloat(p.getAttribute('width') || '0.254'),
          isolate: parseFloat(p.getAttribute('isolate') || '0.3048'),
          pour,
          thermals: p.getAttribute('thermals') !== 'no',
          orphans: p.getAttribute('orphans') === 'yes',
          spacing: spacingAttr ? parseFloat(spacingAttr) : undefined,
          rank: rankAttr ? parseInt(rankAttr, 10) : 1,
          vertices: Array.from(p.querySelectorAll('vertex')).map((v) => ({
            x: parseFloat(v.getAttribute('x') || '0'),
            y: parseFloat(v.getAttribute('y') || '0'),
          })),
        };
      }),
    };
  });

  const { netClasses: parsedClasses, classClearanceMatrix } = parseEagleClasses(brdEl, {
    rvViaOuter,
    rlMinViaOuterMm,
    rlMaxViaOuterMm,
  });

  return {
    board: {
      grid,
      widthMm: maxX,
      heightMm: maxY,
      plainWires,
      ...(plainRects.length > 0 ? { plainRects } : {}),
      ...(plainCircles.length > 0 ? { plainCircles } : {}),
      ...(plainPolygons.length > 0 ? { plainPolygons } : {}),
      plainTexts,
      holes,
      elements,
      signals,
      drc: parsedDrc,
    },
    embeddedLibraries,
    netClasses: parsedClasses.length > 0 ? parsedClasses : undefined,
    classClearanceMatrix: Object.keys(classClearanceMatrix).length > 0 ? classClearanceMatrix : undefined,
  };
}
