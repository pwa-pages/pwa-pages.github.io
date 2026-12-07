npx nx reset
./build_service_worker.sh
./downloadTokensMap.sh
nx run-many --target=prebuild,build,build-extension --all --configuration=development --parallel=false

