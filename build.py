#!/usr/bin/env python3
"""
Zero-dependency atomic builder for 《口袋自动化工厂》.
Gates:
  1. Manifest integrity & orphan file check (src/css, src/js)
  2. Assemble readable single HTML with module boundary markers
  3. Auto-generate src/INDEX.md symbol index
  4. Syntax check via `node --check`
  5. Automated regression suite via `node tests/regression.mjs`
  6. Atomically replace output HTML only if all gates pass
"""
import json, os, re, shutil, subprocess, sys, tempfile

ROOT = os.path.dirname(os.path.abspath(__file__))
MANIFEST_PATH = os.path.join(ROOT, 'manifest.json')


def check_manifest_and_orphans(manifest):
    listed_css = set(manifest['css'])
    listed_js = set(manifest['js'])

    for rel in [manifest['template'], *manifest['css'], *manifest['js']]:
        full = os.path.join(ROOT, rel)
        if not os.path.isfile(full):
            raise FileNotFoundError(f"Manifest entry missing on disk: {rel}")

    for folder, listed in [('src/css', listed_css), ('src/js', listed_js)]:
        disk_files = {
            f"{folder}/{f}"
            for f in os.listdir(os.path.join(ROOT, folder))
            if not f.startswith('.')
        }
        orphans = sorted(disk_files - listed)
        if orphans:
            raise RuntimeError(f"Unlisted orphan file(s) in {folder}: {', '.join(orphans)}")


def generate_symbol_index(manifest):
    out = [
        "# 《口袋自动化工厂》模块与符号索引 (Auto-Generated)",
        "",
        "此文件由 `build.py` 自动生成，供快速定位函数与常量所在模块，请勿手改。",
        "",
        "## CSS 模块",
        "",
    ]
    for rel in manifest['css']:
        lines = open(os.path.join(ROOT, rel), encoding='utf-8').read().splitlines()
        out.append(f"- `{rel}` ({len(lines)} lines)")

    out += ["", "## JS 模块与顶层符号", ""]
    fn_re = re.compile(r'^\s{6}(?:async\s+)?function\s+([A-Za-z0-9_]+)\s*\(')
    const_re = re.compile(r'^\s{6}const\s+([A-Z][A-Z0-9_]{2,})\s*=')

    for rel in manifest['js']:
        lines = open(os.path.join(ROOT, rel), encoding='utf-8').read().splitlines()
        consts, funcs = [], []
        for idx, line in enumerate(lines, 1):
            mc = const_re.match(line)
            if mc:
                consts.append(f"`{mc.group(1)}` (L{idx})")
            mf = fn_re.match(line)
            if mf:
                funcs.append(f"`{mf.group(1)}` (L{idx})")
        out.append(f"### `{rel}` ({len(lines)} lines)")
        if consts:
            out.append(f"- **常量**: {', '.join(consts)}")
        if funcs:
            out.append(f"- **函数 ({len(funcs)})**: {', '.join(funcs)}")
        out.append("")

    index_path = os.path.join(ROOT, 'src', 'INDEX.md')
    open(index_path, 'w', encoding='utf-8').write('\n'.join(out))
    return index_path


def assemble_html(manifest):
    tpl = open(os.path.join(ROOT, manifest['template']), encoding='utf-8').read()
    assert '    /* __STYLE_BUNDLE__ */' in tpl, "Missing /* __STYLE_BUNDLE__ */ marker in template"
    assert '    // __SCRIPT_BUNDLE__' in tpl, "Missing // __SCRIPT_BUNDLE__ marker in template"

    css_parts = []
    for rel in manifest['css']:
        body = open(os.path.join(ROOT, rel), encoding='utf-8').read().rstrip('\n')
        css_parts.append(f"    /* === MODULE: {rel} === */\n{body}")
    css_bundle = '\n\n'.join(css_parts)

    js_parts = []
    for rel in manifest['js']:
        body = open(os.path.join(ROOT, rel), encoding='utf-8').read().rstrip('\n')
        js_parts.append(f"    // === MODULE: {rel} ===\n{body}")
    js_bundle = '\n\n'.join(js_parts)

    html = tpl.replace('    /* __STYLE_BUNDLE__ */', css_bundle, 1)
    html = html.replace('    // __SCRIPT_BUNDLE__', js_bundle, 1)
    return html, js_bundle


def run_cmd(cmd, label):
    res = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True)
    if res.returncode != 0:
        print(f"[FAIL] {label}")
        if res.stdout:
            print(res.stdout)
        if res.stderr:
            print(res.stderr)
        sys.exit(res.returncode)
    print(f"[PASS] {label}")
    if res.stdout.strip():
        for line in res.stdout.strip().splitlines():
            print(f"       {line}")


def main():
    skip_tests = '--no-test' in sys.argv
    manifest = json.load(open(MANIFEST_PATH, encoding='utf-8'))

    # Gate 1: Manifest & orphan check
    check_manifest_and_orphans(manifest)
    print(f"[PASS] Manifest integrity ({len(manifest['css'])} CSS, {len(manifest['js'])} JS, 0 orphans)")

    # Gate 2: Assemble & regenerate symbol index
    html, js_bundle = assemble_html(manifest)
    idx_path = generate_symbol_index(manifest)
    print(f"[PASS] Generated symbol index: {os.path.relpath(idx_path, ROOT)}")

    # Write candidate JS & HTML to temp files first (atomic output)
    out_path = os.path.normpath(os.path.join(ROOT, manifest['output']))
    os.makedirs(os.path.dirname(out_path), exist_ok=True)

    with tempfile.NamedTemporaryFile('w', suffix='.js', encoding='utf-8', delete=False) as tf_js:
        tf_js.write(js_bundle)
        tmp_js = tf_js.name
    with tempfile.NamedTemporaryFile('w', suffix='.html', encoding='utf-8', delete=False) as tf_html:
        tf_html.write(html)
        tmp_html = tf_html.name

    try:
        # Gate 3: Node syntax check
        run_cmd(['node', '--check', tmp_js], 'node --check syntax validation')

        # Gate 4: Automated regression suite
        test_file = os.path.join(ROOT, 'tests', 'regression.mjs')
        if not skip_tests and os.path.isfile(test_file):
            run_cmd(['node', test_file, tmp_js], 'Automated regression tests')

        # Gate 5: Atomic publish
        shutil.move(tmp_html, out_path)
        tmp_html = None
        print(f"[DONE] Published readable single HTML -> {out_path} ({len(html):,} chars)")
    finally:
        if tmp_js and os.path.exists(tmp_js):
            os.remove(tmp_js)
        if tmp_html and os.path.exists(tmp_html):
            os.remove(tmp_html)


if __name__ == '__main__':
    main()
