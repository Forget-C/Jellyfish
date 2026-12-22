set -eu
[ "$(df -k . | tail -1 | awk '{print $4}')" -gt 8388608 ]
docker image inspect neo4j:5.26-community mysql:9.0 --format '{{.Architecture}} {{.RepoDigests}}'
if [ ! -f /private/tmp/jfgraph79/pw ]; then
docker network create jfgraph79
pw=$(openssl rand -hex 16)
umask 077
echo "$pw" >/private/tmp/jfgraph79/pw
docker run -d --name jfgraph79m --network jfgraph79 --memory 1500m --cpus 2 -p 127.0.0.1:43971:3306 -e MYSQL_ROOT_PASSWORD="$pw" -e MYSQL_DATABASE=g mysql:9.0 --skip-log-bin
fi
pw=$(cat /private/tmp/jfgraph79/pw)
docker run -d --name jfgraph79n --network jfgraph79 --memory 1500m --cpus 2 -p 127.0.0.1:43972:7687 -e NEO4J_AUTH=neo4j/"$pw" -e NEO4J_server_memory_heap_max__size=512m -e NEO4J_server_memory_pagecache_size=256m neo4j:5.26-community
