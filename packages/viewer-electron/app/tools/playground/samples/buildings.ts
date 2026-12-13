import { zipSync } from 'fflate';
import { sample } from './documents';

function solid(
  id: number,
  kind: 'SLAB' | 'WALL' | 'COLUMN',
  name: string,
  [x, y, z]: number[],
  [length, depth, height]: number[],
) {
  return [
    `#${id}=IFC${kind}('${String(id).padStart(22, '0')}',$,'${name}',$,$,#6,#${id + 7},$,.NOTDEFINED.);`,
    `#${id + 1}=IFCCARTESIANPOINT((${x}.,${y}.,${z}.));`,
    `#${id + 2}=IFCAXIS2PLACEMENT3D(#${id + 1},$,$);`,
    `#${id + 3}=IFCRECTANGLEPROFILEDEF(.AREA.,$,$,${length}.,${depth}.);`,
    `#${id + 4}=IFCEXTRUDEDAREASOLID(#${id + 3},#${id + 2},#3,${height}.);`,
    `#${id + 5}=IFCSHAPEREPRESENTATION(#4,'Body','SweptSolid',(#${id + 4}));`,
    `#${id + 7}=IFCPRODUCTDEFINITIONSHAPE($,$,(#${id + 5}));`,
  ].join('\n');
}

function courtyard() {
  return `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [ReferenceView_V1.2]'),'2;1');
FILE_NAME('Courtyard.ifc','2026-01-01T10:00:00',('Viewer'),('Viewer'),'Viewer','Viewer','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1=IFCCARTESIANPOINT((0.,0.,0.));
#2=IFCAXIS2PLACEMENT3D(#1,$,$);
#3=IFCDIRECTION((0.,0.,1.));
#4=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-5,#2,$);
#5=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);
#6=IFCLOCALPLACEMENT($,#2);
#7=IFCUNITASSIGNMENT((#5));
#10=IFCPROJECT('0000000000000000000010',$,'Courtyard',$,$,$,$,(#4),#7);
#11=IFCSITE('0000000000000000000011',$,'Plot',$,$,#6,$,$,.ELEMENT.,$,$,$,$,$);
#12=IFCBUILDING('0000000000000000000012',$,'Studio',$,$,#6,$,$,.ELEMENT.,$,$,$);
#13=IFCBUILDINGSTOREY('0000000000000000000013',$,'Entry level',$,$,#6,$,$,.ELEMENT.,0.);
#14=IFCBUILDINGSTOREY('0000000000000000000014',$,'Roof',$,$,#6,$,$,.ELEMENT.,2800.);
#20=IFCRELAGGREGATES('0000000000000000000020',$,$,$,#10,(#11));
#21=IFCRELAGGREGATES('0000000000000000000021',$,$,$,#11,(#12));
#22=IFCRELAGGREGATES('0000000000000000000022',$,$,$,#12,(#13,#14));
#23=IFCRELCONTAINEDINSPATIALSTRUCTURE('0000000000000000000023',$,$,$,(#100,#110,#120,#130,#140,#150,#160,#170,#180),#13);
#24=IFCRELCONTAINEDINSPATIALSTRUCTURE('0000000000000000000024',$,$,$,(#190),#14);
#31=IFCPROPERTYSINGLEVALUE('IsExternal',$,IFCBOOLEAN(.T.),$);
#32=IFCPROPERTYSET('0000000000000000000032',$,'Pset_WallCommon',$,(#31));
#33=IFCRELDEFINESBYPROPERTIES('0000000000000000000033',$,$,$,(#110,#120,#130),#32);
#34=IFCQUANTITYLENGTH('Length',$,$,6200.,$);
#35=IFCELEMENTQUANTITY('0000000000000000000035',$,'Qto_WallBaseQuantities',$,$,(#34));
#36=IFCRELDEFINESBYPROPERTIES('0000000000000000000036',$,$,$,(#110),#35);
#37=IFCMATERIAL('Cedar',$,$);
#38=IFCRELASSOCIATESMATERIAL('0000000000000000000038',$,$,$,(#110,#120,#130),#37);
${solid(100, 'SLAB', 'Plinth', [0, 0, -200], [6800, 4600, 200])}
${solid(110, 'WALL', 'North wall', [0, 1920, 0], [6200, 180, 2800])}
${solid(120, 'WALL', 'West wall', [-3010, 520, 0], [180, 2620, 2800])}
${solid(130, 'WALL', 'Screen', [2060, -300, 0], [180, 2100, 1800])}
${solid(140, 'COLUMN', 'West post', [-3010, -1920, 0], [180, 180, 2800])}
${solid(150, 'COLUMN', 'East post', [3010, -1920, 0], [180, 180, 2800])}
${solid(160, 'COLUMN', 'Porch post', [0, -1920, 0], [180, 180, 2800])}
${solid(170, 'SLAB', 'Lower step', [1510, -2670, -200], [2840, 740, 100])}
${solid(180, 'SLAB', 'Upper step', [1510, -2490, -100], [2840, 380, 100])}
${solid(190, 'SLAB', 'Canopy', [0, 0, 2800], [6640, 4440, 180])}
ENDSEC;
END-ISO-10303-21;
`;
}

export function buildingSamples() {
  const bytes = new TextEncoder().encode(courtyard());
  return ['ifc', 'ifczip'].map((extension) =>
    sample(
      'previews/models/Courtyard.' + extension,
      [extension],
      'Interactive 3D model',
      'Studio with two storeys, walls, columns and an exterior stair. Select North wall to check its cedar material.',
      extension === 'ifc' ? bytes : zipSync({ 'Courtyard.ifc': bytes }),
    ),
  );
}
