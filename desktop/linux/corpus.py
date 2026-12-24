"""Run on a visible Wayland desktop at 2x scale. Set CHROMIUM to the browser executable."""
import base64, json, statistics, sys
import compare

boards={
    'ucamco':'Gerber/pcb-fabrication-data-test-file-2.zip',
    'beaglebone':'IPC-2581/BeagleBone_Black_RevB6_nologo174-AllegroOut.zip',
    'parallella':'ODB++/allegro-parallella-meta-carrier.zip',
    'rigidflex':'ODB++/designodb-rigidflex.tgz',
}
for index,(name,path) in enumerate(boards.items()):
    if sys.argv[1:] and name not in sys.argv[1:]: continue
    file=compare.here.parents[1]/'examples'/path
    compare.out=compare.build/'results'/'desktop'/name
    compare.out.mkdir(parents=True,exist_ok=True)
    data=dict(name=file.name,data=base64.b64encode(file.read_bytes()).decode())
    script=(compare.here/'corpus.js').read_text().replace('__INPUT__',json.dumps(data))
    engines=['chromium','webkit']
    if index%2: engines.reverse()
    for engine in engines:
        print(name,engine,flush=True)
        r=compare.run(engine,script,desktop=True,timeout=300)['board']
        print(r['renderer'],{k:round(statistics.median(row[k] for row in r['rows'])) for k in ['fit','zoom','pan']},flush=True)
