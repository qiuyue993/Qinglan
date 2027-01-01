cmake_minimum_required(VERSION 3.16)
project(Qinglan VERSION 2.1.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

option(QL_PESTO_ONLY "Build an ablation with only the PeSTO baseline evaluation" OFF)

if(MSVC)
    set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
    add_compile_options(/W4 /permissive- /utf-8 /D_CRT_SECURE_NO_WARNINGS)
    add_compile_options($<$<CONFIG:Release>:/O2> $<$<CONFIG:Release>:/arch:AVX2> $<$<CONFIG:Release>:/DNDEBUG>)
    add_compile_options($<$<CONFIG:RelWithDebInfo>:/O2> $<$<CONFIG:RelWithDebInfo>:/arch:AVX2>)
else()
    add_compile_options(-Wall -Wextra -Wno-unused-parameter)
    add_compile_options($<$<CONFIG:Release>:-O3> $<$<CONFIG:Release>:-march=native> $<$<CONFIG:Release>:-DNDEBUG>)
endif()

if(QL_PESTO_ONLY)
    add_compile_definitions(QL_PESTO_ONLY)
endif()

if(NOT CMAKE_BUILD_TYPE AND NOT CMAKE_CONFIGURATION_TYPES)
    set(CMAKE_BUILD_TYPE Release CACHE STRING "Build type" FORCE)
endif()

set(QL_CORE
    src/bitboard.cpp
    src/position.cpp
    src/evaluate.cpp
    src/nnue.cpp
    src/nnue_sf.cpp
    src/search.cpp
    src/syzygy.cpp
    third_party/fathom/tbprobe.cpp
)

add_executable(qinglan src/main.cpp ${QL_CORE})
target_include_directories(qinglan PRIVATE src third_party/fathom)
if(MSVC)
    set_source_files_properties(third_party/fathom/tbprobe.cpp PROPERTIES COMPILE_OPTIONS "/w")
    target_link_options(qinglan PRIVATE "/STACK:2097152")
    target_sources(qinglan PRIVATE src/nnue_avx512.cpp)
    target_compile_definitions(qinglan PRIVATE QL_NNUE_RUNTIME_AVX512)
    set_source_files_properties(src/nnue_avx512.cpp PROPERTIES COMPILE_OPTIONS "/arch:AVX512")
    target_sources(qinglan PRIVATE src/nnue_sf_avx512.cpp)
    target_compile_definitions(qinglan PRIVATE QL_SFNNUE_RUNTIME_AVX512)
    set_source_files_properties(src/nnue_sf_avx512.cpp PROPERTIES COMPILE_OPTIONS "/arch:AVX512")
endif()

add_executable(core_test tests/core_test.cpp src/bitboard.cpp src/position.cpp src/nnue.cpp src/nnue_sf.cpp)
target_include_directories(core_test PRIVATE src)

add_executable(gives_check_test tests/gives_check_test.cpp src/bitboard.cpp src/position.cpp src/nnue.cpp src/nnue_sf.cpp)
target_include_directories(gives_check_test PRIVATE src)

add_executable(nnue_sf_probe tests/nnue_sf_probe.cpp src/bitboard.cpp src/position.cpp src/nnue.cpp src/nnue_sf.cpp)
target_include_directories(nnue_sf_probe PRIVATE src)

add_executable(nnue_sf_inc_test tests/nnue_sf_inc_test.cpp src/bitboard.cpp src/position.cpp src/nnue.cpp src/nnue_sf.cpp)
target_include_directories(nnue_sf_inc_test PRIVATE src)

if(MSVC)
    foreach(tgt core_test nnue_sf_probe nnue_sf_inc_test)
        target_sources(${tgt} PRIVATE src/nnue_sf_avx512.cpp)
        target_compile_definitions(${tgt} PRIVATE QL_SFNNUE_RUNTIME_AVX512)
    endforeach()
endif()
