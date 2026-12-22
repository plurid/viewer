import { textLanguages } from '@/domain/editing/languages';
import { sample } from './documents';
import type { Sample } from '@tools/playground/types';

const snippets: Record<string, string> = {
  plaintext:
    'Field notes\n==========\n\nOpen a file, compare another view, and keep the folder nearby.\n',
  javascript:
    'export function area(width, height) {\n  return width * height;\n}\n\nconsole.log(area(200, 100));\n',
  jsx: 'export function Material({ name }) {\n  return <article><h2>{name}</h2><p>Ready for review</p></article>;\n}\n',
  typescript:
    'export interface Material {\n  name: string;\n  thickness: number;\n}\n\nexport const panel: Material = {\n  name: "Aluminum",\n  thickness: 3,\n};\n',
  tsx: 'interface Props {\n  name: string;\n}\n\nexport function Material({ name }: Props) {\n  return <article><h2>{name}</h2><p>Ready for review</p></article>;\n}\n',
  json: '{\n  "project": "Field notes",\n  "parts": [\n    { "name": "Panel", "quantity": 12 },\n    { "name": "Spacer", "quantity": 24 }\n  ],\n  "reviewed": false\n}\n',
  html: `<!doctype html>
<html lang="en">
  <meta charset="utf-8">
  <title>Field notes</title>
  <h1>A small project, a wider view</h1>
  <p>This local document has no external resources.</p>
</html>
`,
  xml: '<?xml version="1.0" encoding="UTF-8"?>\n<project name="Field notes">\n  <material name="Aluminum" thickness="3"/>\n  <material name="Nylon" thickness="8"/>\n</project>\n',
  css: ':root {\n  color-scheme: light dark;\n  font-family: system-ui, sans-serif;\n}\n\narticle {\n  max-width: 42rem;\n  margin-inline: auto;\n  padding: 2rem;\n}\n',
  scss: '$accent: #376b7b;\n\n.material {\n  color: $accent;\n\n  h2 {\n    margin-block: 0 1rem;\n  }\n}\n',
  less: '@accent: #376b7b;\n\n.material {\n  color: @accent;\n  h2 { margin-bottom: 1rem; }\n}\n',
  markdown: `# Field notes

Keep the project and its evidence visible together.

## Review checklist

- [x] Open the reference drawing
- [ ] Compare the material variants
- [ ] Read the final brief

| Part | Material | Quantity |
| --- | --- | ---: |
| Panel | Aluminum | 12 |
| Spacer | Nylon | 24 |

\`\`\`typescript
const dimensions = { width: 200, height: 100 };
\`\`\`

Unicode: București · 東京 · café.
`,
  python: `from dataclasses import dataclass


@dataclass(frozen=True)
class Panel:
    width: float
    height: float

    def area(self) -> float:
        return self.width * self.height


print(Panel(200, 100).area())
`,
  bash: '#!/bin/sh\n# Fictional example: only prints a greeting when explicitly run.\nprintf "%s\\n" "Hello from the Viewer playground"\n',
  c: '#include <stdio.h>\n\nint main(void) {\n    printf("Panel area: %d\\n", 200 * 100);\n    return 0;\n}\n',
  cpp: `#include <iostream>

struct Panel {
    double width;
    double height;
};

int main() {
    const Panel panel{200, 100};
    std::cout << panel.width * panel.height << "\\n";
}
`,
  csharp:
    'using System;\n\npublic record Panel(double Width, double Height)\n{\n    public double Area => Width * Height;\n}\n',
  go: 'package main\n\nimport "fmt"\n\nfunc main() {\n\tfmt.Println("Panel area:", 200*100)\n}\n',
  rust: `#[derive(Debug)]
struct Panel {
    width: f64,
    height: f64,
}

fn main() {
    let panel = Panel { width: 200.0, height: 100.0 };
    println!("Area: {}", panel.width * panel.height);
}
`,
  java: 'public class Panel {\n    public static void main(String[] args) {\n        System.out.println("Panel area: " + 200 * 100);\n    }\n}\n',
  kotlin:
    'data class Panel(val width: Double, val height: Double) {\n    fun area(): Double = width * height\n}\n\nfun main() {\n    println(Panel(200.0, 100.0).area())\n}\n',
  swift:
    'struct Panel {\n    let width: Double\n    let height: Double\n\n    var area: Double { width * height }\n}\n\nprint(Panel(width: 200, height: 100).area)\n',
  ruby: 'Panel = Struct.new(:width, :height, keyword_init: true) do\n  def area\n    width * height\n  end\nend\n\nputs Panel.new(width: 200, height: 100).area\n',
  php: '<?php\nfunction panelArea(float $width, float $height): float\n{\n    return $width * $height;\n}\n\necho panelArea(200, 100);\n',
  sql: `CREATE TABLE materials (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    quantity INTEGER NOT NULL
);

INSERT INTO materials VALUES (1, 'Aluminum panel', 12);
SELECT name, quantity FROM materials ORDER BY name;
`,
  yaml: 'project: Field notes\nmaterials:\n  - name: Aluminum\n    quantity: 12\n  - name: Nylon\n    quantity: 24\n',
  toml: '[project]\nname = "Field notes"\nreviewed = false\n\n[[materials]]\nname = "Aluminum"\nquantity = 12\n',
  ini: '[project]\nname = Field notes\nreviewed = false\n\n[panel]\nmaterial = Aluminum\nthickness = 3\n',
  docker:
    '# Source inspection only; no build or image pull is started by Viewer.\nFROM scratch\nCOPY README.md /README.md\n',
  diff: '--- a/materials.txt\n+++ b/materials.txt\n@@ -1,2 +1,2 @@\n-Aluminum, 6\n+Aluminum, 12\n Nylon, 24\n',
  graphql:
    'type Material {\n  id: ID!\n  name: String!\n  quantity: Int!\n}\n\ntype Query {\n  materials: [Material!]!\n}\n',
  lua: 'local panel = { width = 200, height = 100 }\n\nlocal function area(value)\n    return value.width * value.height\nend\n\nprint(area(panel))\n',
  r: 'materials <- data.frame(\n  name = c("Aluminum", "Nylon"),\n  quantity = c(12, 24)\n)\n\nprint(materials)\n',
  perl: 'use strict;\nuse warnings;\n\nmy %panel = (width => 200, height => 100);\nprint $panel{width} * $panel{height}, "\\n";\n',
  makefile: '.PHONY: hello\n\nhello:\n\t@printf "%s\\n" "Hello from the Viewer playground"\n',
  scala:
    'case class Panel(width: Double, height: Double):\n  def area: Double = width * height\n\n@main def run(): Unit =\n  println(Panel(200, 100).area)\n',
  dart: 'class Panel {\n  final double width, height;\n  Panel(this.width, this.height);\n  double get area => width * height;\n}\n\nvoid main() => print(Panel(200, 100).area);\n',
  elixir:
    'defmodule Panel do\n  defstruct width: 200, height: 100\n\n  def area(%Panel{width: w, height: h}), do: w * h\nend\n\nIO.puts(Panel.area(%Panel{}))\n',
  erlang: '-module(panel).\n-export([area/2]).\n\narea(Width, Height) -> Width * Height.\n',
  haskell:
    'data Panel = Panel { width :: Double, height :: Double }\n\narea :: Panel -> Double\narea p = width p * height p\n\nmain :: IO ()\nmain = print (area (Panel 200 100))\n',
  clojure:
    '(defn area [{:keys [width height]}]\n  (* width height))\n\n(println (area {:width 200 :height 100}))\n',
  elm: 'module Panel exposing (area)\n\n\narea : { width : Float, height : Float } -> Float\narea panel =\n    panel.width * panel.height\n',
  zig: 'const std = @import("std");\n\nconst Panel = struct { width: f64, height: f64 };\n\npub fn main() void {\n    const panel = Panel{ .width = 200, .height = 100 };\n    std.debug.print("{d}\\n", .{panel.width * panel.height});\n}\n',
  julia:
    'struct Panel\n    width::Float64\n    height::Float64\nend\n\narea(p::Panel) = p.width * p.height\nprintln(area(Panel(200, 100)))\n',
  ocaml:
    'type panel = { width : float; height : float }\n\nlet area p = p.width *. p.height\nlet () = Printf.printf "%f\\n" (area { width = 200.; height = 100. })\n',
  fsharp:
    'type Panel = { Width: float; Height: float }\n\nlet area panel = panel.Width * panel.Height\nprintfn "%f" (area { Width = 200.0; Height = 100.0 })\n',
  vbnet:
    'Module Panel\n    Function Area(width As Double, height As Double) As Double\n        Return width * height\n    End Function\n\n    Sub Main()\n        Console.WriteLine(Area(200, 100))\n    End Sub\nEnd Module\n',
  powershell:
    '$panel = @{ Width = 200; Height = 100 }\nWrite-Output ($panel.Width * $panel.Height)\n',
  batch: '@echo off\nset /a area=200*100\necho Panel area: %area%\n',
  cmake:
    'cmake_minimum_required(VERSION 3.20)\nproject(FieldNotes LANGUAGES C)\nadd_executable(panel main.c)\n',
  groovy:
    'class Panel {\n    double width, height\n    double area() { width * height }\n}\n\nprintln new Panel(width: 200, height: 100).area()\n',
  nix: '{ pkgs ? import <nixpkgs> { } }:\npkgs.mkShell {\n  name = "field-notes";\n  packages = [ pkgs.jq ];\n}\n',
  hcl: 'variable "panel_width" {\n  type    = number\n  default = 200\n}\n\noutput "panel_area" {\n  value = var.panel_width * 100\n}\n',
  protobuf:
    'syntax = "proto3";\n\nmessage Material {\n  string name = 1;\n  int32 quantity = 2;\n}\n',
  solidity:
    '// SPDX-License-Identifier: MIT\npragma solidity ^0.8.20;\n\ncontract Panel {\n    function area(uint256 width, uint256 height) external pure returns (uint256) {\n        return width * height;\n    }\n}\n',
  objectivec:
    '#import <Foundation/Foundation.h>\n\nint main(void) {\n    @autoreleasepool {\n        NSLog(@"Panel area: %d", 200 * 100);\n    }\n    return 0;\n}\n',
  nasm: 'section .text\nglobal _start\n\n_start:\n    mov eax, 200\n    imul eax, 100\n    ret\n',
  properties: '# Field notes\nproject.name=Field notes\npanel.width=200\npanel.height=100\n',
  rest: 'Field notes\n===========\n\nA short walk, a few photographs and *time* to look around.\n\n- Aluminum, 12\n- Nylon, 24\n',
  asciidoc:
    '= Field notes\n\nA short walk, a few photographs and _time_ to look around.\n\n* Aluminum, 12\n* Nylon, 24\n',
  nginx:
    'server {\n    listen 8080;\n    root /srv/field-notes;\n    location / {\n        try_files $uri $uri/ =404;\n    }\n}\n',
  latex:
    '\\documentclass{article}\n\\begin{document}\n\\section{Field notes}\nA panel of $200 \\times 100$ millimetres.\n\\end{document}\n',
};

const variants: Record<string, string> = {
  geojson:
    '{\n  "type": "FeatureCollection",\n  "features": [\n    {\n      "type": "Feature",\n      "properties": {\n        "name": "Picnic spot"\n      },\n      "geometry": {\n        "type": "Point",\n        "coordinates": [\n          2.3522,\n          48.8566\n        ]\n      }\n    }\n  ]\n}\n',
  topojson:
    '{\n  "type": "Topology",\n  "objects": {\n    "places": {\n      "type": "GeometryCollection",\n      "geometries": [\n        {\n          "type": "Point",\n          "coordinates": [\n            0,\n            0\n          ],\n          "properties": {\n            "name": "Picnic spot"\n          }\n        }\n      ]\n    }\n  },\n  "arcs": []\n}\n',
  gpx: '<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Viewer playground" xmlns="http://www.topografix.com/GPX/1/1">\n  <trk>\n    <name>Morning walk</name>\n    <trkseg>\n      <trkpt lat="48.8566" lon="2.3522"><ele>35</ele></trkpt>\n      <trkpt lat="48.8584" lon="2.2945"><ele>33</ele></trkpt>\n    </trkseg>\n  </trk>\n</gpx>\n',
  kml: '<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2">\n  <Placemark>\n    <name>Picnic spot</name>\n    <Point><coordinates>2.3522,48.8566,0</coordinates></Point>\n  </Placemark>\n</kml>\n',
  xsd: '<?xml version="1.0"?>\n<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema">\n  <xs:element name="material">\n    <xs:complexType>\n      <xs:attribute name="name" type="xs:string" />\n      <xs:attribute name="quantity" type="xs:integer" />\n    </xs:complexType>\n  </xs:element>\n</xs:schema>\n',
  org: '* Field notes\n** TODO Pack a camera\n** DONE Check the weather\n',
  bib: '@article{river2025,\n  title = {Reading a river from its floodplain},\n  author = {Mira Patel and Eli Rhodes},\n  year = {2025},\n  journal = {Field Studies},\n  volume = {18}, number = {3}, pages = {42--57},\n  doi = {10.0000/example.river},\n  keywords = {rivers, field surveys, water levels},\n  abstract = {Seasonal marks on willows and changes in riverbank sediment give two ways to trace a flood. We compare observations from three survey sites along the same river.}\n}\n@book{atlas2021,\n  title = {A field atlas of urban waterways},\n  author = {Samira Chen}, publisher = {Orchard Press}, year = {2021}\n}\n@incollection{photo2024,\n  title = {Repeat photography at fixed survey points},\n  author = {Jonas Lind}, booktitle = {Methods in the field}, year = {2024}\n}\n@article{birds,\n  title = {Bird counts along restored channels},\n  author = {Ari Costa}, journal = {Field Studies}\n}\n@book{delta2019,\n  title = {Life in a tidal delta},\n  author = {Imani Baker}, publisher = {Cedar House}, year = {2019}\n}\n',
  biblatex:
    '@article{field, title={Field observations}, author={Lin, Mia}, journaltitle={Field Studies}, date={2024-06}}\n',
  bibtex: '@book{atlas, title={A field atlas}, author={Mia Lin}, year={2025}}\n',
  ris: 'TY  - JOUR\nTI  - A walk along the river\nAU  - Lin, Mia\nPY  - 2025\nER  -\n',
  enw: '%0 Journal Article\n%T A walk along the river\n%A Lin, Mia\n%D 2025\n',
  nbib: 'PMID- 00000000\nTI  - A walk along the river\nFAU - Lin, Mia\nDP  - 2025 Jan\n',
  cjs: 'module.exports = { name: "Field notes", reviewed: false };\n',
  cts: 'const project: string = "Field notes";\nexport = project;\n',
  jsonc: '// Comments are shown as source.\n{\n  "name": "Field notes",\n  "reviewed": false\n}\n',
  json5: '// JSON5 source: unquoted key and trailing comma.\n{\n  name: "Field notes",\n}\n',
  xhtml: `<?xml version="1.0"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head>
    <title>Field notes</title>
  </head>
  <body>
    <h1>A local XHTML document</h1>
    <p>No external assets.</p>
  </body>
</html>
`,
  vue: '<template>\n  <article><h1>{{ title }}</h1><p>Vue source is inspected, not executed.</p></article>\n</template>\n\n<script setup>\nconst title = "Field notes";\n</script>\n',
  svelte:
    '<script>\n  let title = "Field notes";\n</script>\n\n<article>\n  <h1>{title}</h1>\n  <p>Svelte source is inspected, not executed.</p>\n</article>\n',
  plist:
    '<?xml version="1.0"?><plist version="1.0"><dict><key>Name</key><string>Field notes</string><key>Reviewed</key><false/></dict></plist>\n',
  xsl: `<?xml version="1.0"?>
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
  <xsl:template match="/">
    <h1><xsl:value-of select="project/@name" /></h1>
  </xsl:template>
</xsl:stylesheet>
`,
};

export function textSamples(): Sample[] {
  const result: Sample[] = [];
  for (const language of textLanguages) {
    for (const format of language.extensions) {
      if (format === 'svg') continue; // The image catalog supplies a genuine SVG.
      const bytes = variants[format] ?? snippets[language.id];
      if (!bytes) throw new Error(`Missing playground recipe for ${language.id}.`);
      const family = ['html', 'htm', 'xhtml'].includes(format) ? 'documents' : 'code-and-data';
      result.push(
        sample(
          `previews/${family}/Example.${format}`,
          [format],
          family === 'documents'
            ? 'Sandboxed HTML rendering and source'
            : `${language.label} source`,
          `${language.label} example; source coverage does not imply executing the project.`,
          bytes,
        ),
      );
    }
    for (const name of language.names ?? [])
      result.push(
        sample(
          `previews/code-and-data/conventional-names/${name}`,
          [],
          `${language.label} source`,
          'Conventional filename detection.',
          snippets[language.id],
        ),
      );
  }
  for (const [name, formats, bytes] of [
    [
      'Example.csv',
      ['csv'],
      'Part,Material,Quantity\nPanel,Aluminum,12\nSpacer,"Nylon, white",24\n',
    ],
    ['Example.tsv', ['tsv'], 'Part\tMaterial\tQuantity\nPanel\tAluminum\t12\nSpacer\tNylon\t24\n'],
    [
      'Events.jsonl',
      ['jsonl'],
      '{"event":"open","plane":"folder"}\n{"event":"preview","format":"pdf"}\n',
    ],
    [
      '.env',
      ['env'],
      '# Fictional local settings; no credentials.\nPROJECT_NAME="Field notes"\nLOCAL_PORT=8080\n',
    ],
    ['.env.local', [], 'PROJECT_NAME="Local field notes"\n'],
    [
      '.gitignore',
      ['gitignore'],
      '# A source-preview example; no files are removed.\nnode_modules/\nout/\n.DS_Store\n',
    ],
    ['README', [], 'Field notes\n\nConventional plain-text filename.\n'],
    ['LICENSE', [], 'CC0 1.0: this generated sample text is dedicated to the public domain.\n'],
  ] as [string, string[], string][]) {
    result.push(
      sample(
        `previews/code-and-data/${name}`,
        formats,
        name.endsWith('.csv') || name.endsWith('.tsv')
          ? 'Delimited table and source'
          : 'Text/source',
        'A declared text/data format or conventional filename.',
        bytes,
      ),
    );
  }
  return result;
}
