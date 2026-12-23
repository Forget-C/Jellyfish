#!/usr/bin/env bash
# 在独立工作树根目录运行。输出目录必须尚不存在。
set -euo pipefail
sha=${1:?需要完整提交号}
out=${2:?需要新的绝对目录}
check_tree() {
    [[ $(git rev-parse HEAD) == "$sha" && -z $(git status --porcelain) && ! -e backend/.env ]]
}
check_tree
[[ $out == /* && -z ${JELLYFISH_TEST_MYSQL_URL:-} ]]
mkdir "$out"
echo "$sha" > "$out/version"
cd backend
export UV_NO_SYNC=1
run=(uv run --frozen python -m pytest --noconftest -p no:cacheprovider -m 'not integration')
files=(tests/agent_validation/test_{story_*,fact_*,chapter_*,extension,identity_clues,identity_inquiry,later_evidence,goal,retry,handover,owner_correction,full_path,reference_submissions,reference_chain,candidate_book,event_review,source_coverage,capacity,budget,compaction,correction_stop,dispatch,finish,reserve,stagnation}.py)
"${run[@]}" --collect-only -q "${files[@]}" > "$out/collection"
grep '^tests/agent_validation/.*\.py::' "$out/collection" > "$out/all"
# 对照 43 定版表。E3/E8 取 stop 中的原稿，E4 取第一份，其他重复参数归其余回归。
awk -F '::' '
/test_story_autonomy.py::/ ||
/test_story_release.py::test_release\[/ ||
/test_story_staged.py::test_before_adoption\[4-/ ||
/test_story_staged.py::test_worker_stops\[.*-3\]/ ||
/test_story_stop.py::.*(\[3[-\]]|test_boundary\[8\]|test_cancel_refresh)/ ||
/test_story_boundary.py::test_boundary\[(E-4_0|E-5|C-6|F-3)\]/ ||
/test_extension.py::test_repair_after_evidence\[(reject|stop|revoke)\]/' "$out/all" > "$out/F637"
[[ $(wc -l < "$out/F637") -eq 47 ]]
grep -vxFf "$out/F637" "$out/all" > "$out/other"
case ${3:-all} in
    collect) exit 0 ;;
    other) groups=(other) ;;
    F637) groups=(F637-1 F637-2 F637-3) ;;
    all) groups=(other F637-1 F637-2 F637-3) ;;
    *) exit 2 ;;
esac
# 每组在独立进程运行。完整实收和回执仅保存为压缩日志。
status=0
for group in "${groups[@]}"; do
    code=0
    cases=()
    while IFS= read -r node; do cases+=("$node"); done < "$out/${group%-*}"
    "${run[@]}" -vs --tb=short "${cases[@]}" 2>&1 | gzip -1 > "$out/$group.log.gz" || { code=1; status=1; }
    (cd .. && check_tree)
    echo "$group $code" >> "$out/progress"
done
exit "$status"
