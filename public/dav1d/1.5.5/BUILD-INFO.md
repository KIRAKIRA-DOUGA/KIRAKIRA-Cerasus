# dav1d wasm build information

- dav1d version: 1.5.5
- dav1d commit: 6c7bee685677fd997a431302be4fea8ea4017606
- emsdk version: 7.0.0
- emsdk commit: 1693ce7359fc9694f198694f902a2cc061239b86
- meson version: 1.12.1
- ninja version: 1.13.2
- build script: scripts/dav1d/build.sh
- wrapper: scripts/dav1d/wrapper.c

## dav1d meson options

`-Ddefault_library=static -Denable_asm=false -Denable_tools=false -Denable_examples=false -Denable_tests=false -Denable_docs=false -Dbitdepths=8,16 -Dbuildtype=release`

Both variants compile dav1d with `-O3 -msimd128`. The pthread variant adds `-pthread`.

## emscripten link options

Common:

`-O3 -msimd128 --no-entry -sMODULARIZE=1 -sEXPORT_ES6=1 -sENVIRONMENT=worker -sFILESYSTEM=0 -sALLOW_MEMORY_GROWTH=1 -sINITIAL_MEMORY=67108864 -sSTACK_SIZE=1048576 -sABORTING_MALLOC=0`

Exported functions:

`_kk_dav1d_open _kk_dav1d_send _kk_dav1d_get_picture _kk_dav1d_release_picture _kk_dav1d_flush _kk_dav1d_close _kk_dav1d_version _kk_picture_struct_size _malloc _free`

Exported runtime methods: `HEAPU8`, `wasmMemory`.

The pthread build additionally uses:

`-pthread -sPTHREAD_POOL_SIZE=Math.min(navigator.hardwareConcurrency||1,8)`
