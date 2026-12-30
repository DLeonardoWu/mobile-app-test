"""管理台只读冒烟测试。先启动本机 web 服务，安装 Playwright 和 Edge。"""
import argparse

from playwright.sync_api import expect, sync_playwright


def verify(page, port):
    errors = []
    unexpected = []
    page.on("pageerror", lambda err: errors.append(str(err)))

    def read_only(route):
        if route.request.method == "GET":
            route.continue_()
        else:
            unexpected.append(route.request.method)
            route.abort()

    page.route("**/*", read_only)
    page.set_default_timeout(20000)
    expect.set_options(timeout=20000)
    find = page.locator

    def tab(name):
        find(f'nav button[data-tab="{name}"]').click()
        find("main h1").wait_for()

    page.goto(f"http://127.0.0.1:{port}/")
    expect(find("main h1")).to_have_text("测试总览", timeout=60000)
    expect(find(".metric")).to_have_count(4)
    expect(find('nav [data-tab="cases"]')).to_have_count(0)
    expect(find('nav [data-tab="review"]')).to_be_visible()
    targets = page.request.get(f"http://127.0.0.1:{port}/api/coverage").json()["rows"]
    cases = int(find(".ring strong").inner_text())
    assert cases == sum(bool(r.get("scriptId")) and r["status"] != "暂跳" for r in targets)
    for index in range(find(".milestones button").count()):
        button = find(".milestones button").nth(index)
        expected = button.locator("b").inner_text()
        button.click()
        expect(find("#covRows .pager")).to_contain_text(f"共 {expected} 条")
        tab("overview")
    for index in range(find(".progress-title button").count()):
        button = find(".progress-title button").nth(index)
        label, expected = button.inner_text().split()[:2]
        button.click()
        expect(find("#covProgress")).to_have_value("pending" if label == "待编写" else "conflict")
        expect(find("#covRows .pager")).to_contain_text(f"共 {expected} 条")
        tab("overview")
    find('[data-days="14"]').click()
    expect(find(".day-col")).to_have_count(14)
    if find(".day-col:enabled").count():
        day = find(".day-col:enabled").last
        date = day.get_attribute("data-day")
        total = day.locator(".day-volume").inner_text()
        day.click()
        expect(find("#reportDay")).to_have_value(date)
        expect(find("#reportStates button b").first).to_have_text(total)
        row = find("#reportList .runrow").first
        case_id = row.get_attribute("data-case")
        find("#reportQuery").fill(case_id)
        row.click()
        find("main .crumb").click()
        expect(find("#reportQuery")).to_have_value(case_id)
        expect(find("#reportDay")).to_have_value(date)
        tab("overview")

    find(".ring").click()
    expect(find("#covRows .pager")).to_contain_text(f"共 {cases} 条")
    expect(find("#covProgress")).to_have_value("linked")
    find("#covClear").click()
    expect(find("#covExtra")).to_be_hidden()
    expect(find("#covRows .pager")).to_contain_text(f"共 {len(targets)} 条")
    find("#covRunnable").check()
    runnable = sum(r["canRun"] for r in targets)
    if runnable:
        expect(find("#covRows .pager")).to_contain_text(f"共 {runnable} 条")
        expect(find("#covRows .run-one").first).to_be_enabled()
        if find("#covRows [data-sit]").count():
            launch = find("#covRows [data-sit]").first
            case_id = launch.get_attribute("data-sit")
            launch.click()
            expect(find("#sectionDialog")).to_contain_text("SIT 独立回归")
            expect(find("#sectionDialog [data-confirm-sit]")).to_have_attribute("data-execute", case_id)
            find("#sectionDialog .chip").click()
            expect(find("#sectionDialog")).not_to_be_visible()
            expect(find("#covRunnable")).to_be_checked()
    find("#covClear").click()

    # 按目标核对每一行的脚本绑定，含替代编号、仅限资金往返、暂跳和人工核对。
    find("#covRows .pager select").select_option("100")
    visible = []
    while True:
        visible.extend(find("#covRows [data-target]").evaluate_all("""rows => rows.map(row=>{
          const button=row.querySelector('[data-sit],[data-execute]');
          return [row.dataset.target,button?.dataset.sit||button?.dataset.execute||null];
        })"""))
        forward = find("#covRows .pager button").last
        if forward.is_disabled():
            break
        forward.click()
    assert visible == [[r["id"], r.get("scriptId") if r["canRun"] else None] for r in targets]
    find("#covRows .pager select").select_option("20")

    for result in ("blocked", "fail"):
        find("#covReplay").select_option(result)
        count = sum(r.get("lastReplay", {}).get("result") == result for r in targets)
        if not count:
            continue
        expect(find("#covRows .pager")).to_contain_text(f"共 {count} 条")
        choices = find("#covBlocker option").all_inner_texts()[1:]
        assert sum(int(label.split()[-1]) for label in choices) == count
        for pos, label in enumerate(choices, 1):
            find("#covBlocker").select_option(index=pos)
            expect(find("#covRows .pager")).to_contain_text(f"共 {label.split()[-1]} 条")
        find("#covBlocker").select_option(index=0)
        report = find("#covRows [data-latest-replay]").first
        run = report.get_attribute("data-latest-replay")
        report.click()
        find("main .crumb").wait_for()
        assert run in page.url
        find("main .crumb").click()
        expect(find("#covReplay")).to_have_value(result)
    find("#covClear").click()
    find("#covMore").click()
    for scope, predicate in [
        ("pairs", lambda r: r.get("fundGroup")),
        ("manual", lambda r: r["stage"] == "需人工核对"),
        ("sit", lambda r: r["canRun"] and r.get("sitEffect")),
        ("limited", lambda r: r["canRun"] and r.get("replayScope")),
        ("latest", lambda r: r.get("checked")),
        ("packets", lambda r: r.get("sampleCheck", {}).get("family") == "现金红包"),
        ("quickPay", lambda r: r.get("sampleCheck", {}).get("family") == "钱包快付"),
        ("needsData", lambda r: r.get("sampleCheck") and not r["sampleCheck"]["matched"]),
        ("receiptMissing", lambda r: r["canRun"] and r.get("receiptCheck") and not r["receiptCheck"]["matched"]),
    ]:
        count = sum(bool(predicate(r)) for r in targets)
        if not count:
            continue
        find("#covProgress").select_option(scope)
        expect(find("#covRows .pager")).to_contain_text(f"共 {count} 条")
        if scope == "receiptMissing":
            expect(find("#covBlockers a[download]")).to_have_attribute("href", "/api/receipts/template?id=all")
            find("#covRows [data-detail]").first.click()
            expect(find("#case-detail a[download]")).to_contain_text("下载本条空模板")
            find("main .crumb").click()
            expect(find("#covProgress")).to_have_value(scope)
    find("#covClear").click()

    if find("#covExtra").is_hidden():
        find("#covMore").click()
    find("#covProgress").select_option("temp")
    expect(find("#covCount")).to_contain_text("22 /")
    find("#covRows .pager select").select_option("50")
    expect(find("#covRows [data-target]")).to_have_count(22)
    assert set(find("#covRows [data-target]").evaluate_all("rows=>rows.map(r=>r.dataset.target)")) == {"CASE-003","CASE-037","CASE-038","CASE-051","CASE-054","CASE-055","CASE-075","CASE-076","CASE-117","CASE-118","CASE-121","CASE-146","CASE-147","CASE-148","CASE-149","CASE-183","CASE-184","CASE-185","CASE-186","CASE-187","CASE-188","CASE-189"}
    expect(find('#covRows [data-target="CASE-003"] [data-label="验收"]')).to_contain_text("暂跳")
    expect(find("#covRows .target-actions button")).to_have_count(0)
    find("#covRows .pager select").select_option("20")
    find("#covClear").click()
    find("#covQuery").fill("case-072")
    expect(find("#covRows [data-target]")).to_have_count(1)
    if any(r["stage"] == "本轮已核账" and r["number"] == 72 for r in targets):
        expect(find("#covRows .target-actions")).to_have_text("本轮已核账")
        expect(find("#covRows .target-actions button")).to_have_count(0)
    find("#covRows [data-detail]").press("Enter")
    active = next(r for r in targets if r["id"] == "CASE-072")
    for value in ("原表预期", active["expected"], active["title"], active["desktopTitle"], "旧脚本修改的是登录密码"):
        expect(find("#case-detail")).to_contain_text(value)
    expect(find("#case-detail")).to_contain_text("CASE-072-PAY")
    find('[data-pane="script"]').click()
    expect(find("#case-script .entry-line")).to_contain_text("async function runLive")
    expect(find("#case-script .script-file")).to_contain_text("src/b04Live.ts")
    find('#case-script [data-format="yaml"]').click()
    expect(find("#case-script pre")).to_contain_text("id: CASE-072-PAY")
    expect(find("#case-script pre")).to_contain_text("steps:")
    with page.expect_request(lambda req: "/api/case-detail?" in req.url
                             and req.headers.get("x-mtest-refresh") == "1"):
        find("#refresh").click()
    expect(find("#case-script")).to_be_visible()
    find('[data-pane="runs"]').click()
    expect(find("#case-runs")).to_be_visible()
    total = next(r["runs"] for r in targets if r["id"] == "CASE-072")
    expect(find(".case-run")).to_have_count(total)
    if total:
        report = find(".case-run").first
        run = report.get_attribute("data-run")
        report.click()
        expect(find(".case-tabs")).to_have_count(0)
        assert run in page.url and "CASE-072-PAY" in page.url
        find("main .crumb").click()
        expect(find("#case-runs")).to_be_visible()
    page.keyboard.press("Escape")
    expect(find("#covQuery")).to_have_value("case-072")

    find("#covQuery").fill("228")
    find("#covRows [data-target]").first.click()
    expect(find("#case-detail")).to_contain_text("暂跳")
    expect(find("main .run-one")).to_have_count(0)
    find('[data-pane="script"]').click()
    expect(find("#case-script")).to_contain_text("尚未关联脚本")
    find("main .crumb").click()
    find("#covClear").click()
    page.keyboard.press("Control+k")
    find("#findText").fill("072")
    expect(find("#findList button")).to_have_count(1)
    page.keyboard.press("Enter")
    expect(find("#case-detail")).to_contain_text("CASE-072-PAY")
    find("main .crumb").click()
    expect(find("#covQuery")).to_have_value("")
    page.keyboard.press("Control+k")
    find("#findText").fill("DCEP-LOGIN-001")
    expect(find("#findList button")).to_have_count(1)
    page.keyboard.press("Enter")
    expect(find("#case-detail")).to_contain_text("通用脚本")
    expect(find("#case-script")).to_contain_text("DCEP-LOGIN-001")
    find("main .crumb").click()
    expect(find("#covRows")).to_be_visible()
    page.goto(f"http://127.0.0.1:{port}/#cases")
    expect(find("#covRows")).to_be_visible()
    expect(find("nav [data-tab=coverage]")).to_have_attribute("aria-current", "page")

    tab("batch")
    expect(find("#launch")).to_be_disabled()
    find("#selectReady").click()
    find("#clearPicked").click()
    expect(find("#launch")).to_be_disabled()
    page.set_viewport_size({"width": 390, "height": 844})
    for name in ("overview", "coverage", "reports", "assets", "batch", "data", "studio", "team", "review", "devices"):
        tab(name)
        if name == "coverage":
            find("#covQuery").fill("072")
            find("#covRows [data-detail]").click()
            for pane in ("detail", "runs", "script"):
                find(f'[data-pane="{pane}"]').click()
                expect(find(f"#case-{pane}")).to_be_visible()
                assert find(".pane-body").evaluate("el => el.scrollWidth <= el.clientWidth + 1"), pane
            find("main .crumb").click()
            expect(find("#covQuery")).to_have_value("072")
            find("#covClear").click()
        if name == "review":
            expect(find('#reviewGroup option[value^="B"]:not([value="B04-B07"])')).to_have_count(28)
            expect(find('#reviewGroup option[value="temp"]')).to_have_count(1)
            expect(find('#reviewGroup option[value="skipped"]')).to_have_count(1)
            expect(find('#reviewGroup option[value="B04-B07"]')).to_have_count(1)
            for group, count in [("temp", 22), ("skipped", 25), ("B07", 6), ("B08", 9), ("B09", 8), ("B10", 6), ("B11", 8), ("B12", 10), ("B13", 7), ("B14", 1)]:
                find("#reviewGroup").select_option(group)
                expect(find("#reviewMarks")).to_contain_text(group)
                expect(find(".review-table tbody tr")).to_have_count(count)
                if group in ("temp","skipped"):
                    expect(find(".review-table [data-sit]")).to_have_count(0)
                    paused = ["CASE-003", "CASE-051", "CASE-054", "CASE-055", "CASE-117", "CASE-118", "CASE-146", "CASE-147", "CASE-148", "CASE-149", "CASE-183","CASE-184","CASE-185","CASE-186","CASE-187","CASE-188","CASE-189"] if group == "temp" else ["CASE-001", "CASE-023", "CASE-042", "CASE-043", "CASE-044", "CASE-045", "CASE-062", "CASE-073", "CASE-074", "CASE-096", "CASE-102", "CASE-107", "CASE-112", "CASE-113", "CASE-139", "CASE-190","CASE-191","CASE-192","CASE-193","CASE-194","CASE-203"]
                    for case in paused:
                        row = find(".review-table tbody tr").filter(has=find(f'[data-mark="{case}"]'))
                        expect(row.locator('td[data-col="业务验收"]')).to_have_text("部分验证" if case in ("CASE-051", "CASE-054", "CASE-055", "CASE-117", "CASE-118", "CASE-146", "CASE-147", "CASE-148", "CASE-149", "CASE-183","CASE-184","CASE-185","CASE-186","CASE-187","CASE-188","CASE-189") else "暂跳")
                        expect(row.locator(".review-actions")).to_contain_text("暂不执行")
                        expect(row.locator('td[data-col="本次执行"]')).to_contain_text("暂不执行")
                        expect(row.locator('td[data-col="本次执行"]')).not_to_contain_text("通过")
                if group == "B07":
                    expect(find('.review-table [data-sit="CASE-005"]')).to_have_count(1)
                    if any(r["stage"] == "本轮已核账" and r["number"] == 72 for r in targets):
                        expect(find('.review-table [data-sit="CASE-072-PAY"]')).to_have_count(0)
                if group == "B08":
                    expect(find("main")).to_contain_text("付钱码 POS 消费 7 条")
                if group == "B14":
                    expect(find(".review-table .review-note")).to_contain_text("未点下一步")
                    button = find('.review-table [data-sit="CASE-195"]')
                    button.click()
                    expect(find("#sectionDialog")).to_contain_text("不提交停用")
                    expect(find("#sectionDialog [data-confirm-business]")).to_have_attribute("data-confirm-business", "CASE-195")
                    expect(find("#sectionDialog [data-confirm-business]")).to_have_text("同意协议并申请查询一次")
                    find("#sectionDialog .chip").click()
                if group in ("B08", "B09", "B10", "B12", "B13"):
                    for n in {"B08": (15, 16, 17, 18, 19, 20, 70), "B09": (24, 25, 26, 27, 35, 61), "B10": (31,), "B12": (128, 129, 130, 131, 134, 136), "B13": (144,)}[group]:
                        entry = next(r for r in targets if r["number"] == n)
                        if entry.get("canRun") and "@" in entry.get("businessToken", ""):
                            button = find(f'.review-table [data-sit="{entry["id"]}"]')
                            expect(button).to_have_text("一键复测")
                            expect(button).to_have_attribute("data-token", entry["businessToken"])
                            button.click()
                            expect(find("#sectionDialog [data-confirm-business]")).to_have_attribute("data-confirm-business", entry["businessToken"])
                            if group == "B12":
                                expect(find("#sectionDialog")).to_contain_text("确认转钱包 0.01 元" if n in (134, 136) else "确认扫码转钱 0.01 元")
                            if group in ("B08", "B10"):
                                expect(find("#sectionDialog")).to_contain_text("确认调序并 POS 消费 0.01 元" if group == "B10" else "确认 POS 消费")
                            find("#sectionDialog .chip").click()
                if group in ("B09", "B10", "B11", "B12", "B13"):
                    trials = {"B09": (24, 25, 26, 27, 35, 61), "B10": (28, 31), "B11": (99,), "B12": (123, 128, 129, 130, 131, 132, 133, 134, 135, 136), "B13": (141, 143, 144, 145, 150, 151)}[group]
                    settled = [r for r in targets if r["number"] in trials and r["stage"] == "本轮已核账"]
                    retested = [r for r in targets if r["number"] in trials and "@" in r.get("businessToken", "")]
                    expect(find("main")).to_contain_text(f"资金核对 {len(settled)+len(retested)}/{len(trials)}")
                    for entry in settled:
                        row = find(".review-table tbody tr").filter(has=find(f'[data-mark="{entry["scriptId"]}"]'))
                        expect(row.locator("[data-sit]")).to_have_count(0)
                        expect(row.locator(".review-actions")).to_contain_text("本轮已核账")
                        expect(row.locator("[data-review-run]")).to_have_attribute("data-review-run", entry["lastReplay"]["runId"])
                        expect(row.locator(".review-note")).to_contain_text(entry["note"])
                if group in ("B07", "B09", "B10", "B11", "B12", "B13", "B14", "temp", "skipped"):
                    board = page.request.get(f"http://127.0.0.1:{port}/api/review-board?group={group}").json()
                    last = {r["id"]: r.get("lastReplay") for r in board["rows"]}
                    extras = {r["runId"]: r for r in board["extras"]}
                    for row in find(".review-table tbody tr").all():
                        case = row.locator("[data-mark]").get_attribute("data-mark")
                        ref = board["plan"]["reviewEvidence"].get(case, {})
                        replay = last.get(ref.get("caseId", case))
                        if not replay:
                            continue
                        expect(row.locator("[data-review-run]")).to_have_attribute("data-review-run", replay["runId"])
                        if ref.get("runId") != replay["runId"]:
                            continue
                        if ref.get("stop") and replay["result"] != "pass":
                            expect(row.locator('td[data-col="本次执行"]')).to_contain_text(ref["stop"])
                        for part in ref.get("earlier", []):
                            if extras.get(part["runId"], {}).get("caseId") == case:
                                expect(row.locator(f'.review-extra a[href="#reports/report/{part["runId"]}/{case}"]')).to_have_text(part["label"])
                        extra = extras.get(ref.get("supplement"))
                        if extra and extra["caseId"] == case:
                            link = row.locator(".review-extra a").last
                            expect(link).to_have_attribute("href", f'#reports/report/{extra["runId"]}/{case}')
                            if extra.get("result") == "pass" and extra.get("steps"):
                                expect(link).to_contain_text(f'{extra["steps"]} 步通过')
            find("#reviewFind").fill("095")
            find('[data-review-match="B01"]').first.click()
            expect(find("#reviewGroup")).to_have_value("B01")
            expect(find(".review-table tbody tr")).to_have_count(9)
            expect(find(".review-table [data-mark]")).to_have_count(9)
            expect(find("#reviewMarks")).to_contain_text("已有真机核查记录")
            find("#reviewAfter").click()
            expect(find("#reviewGroup")).to_have_value("B02")
            comparison = find(".review-table tr").filter(has=find('[data-review-case="CASE-071"]')).locator("details")
            comparison.locator("summary").click()
            expect(comparison.locator("li").first).to_be_visible()
            expect(comparison).to_contain_text("预期")
        if name == "assets":
            search = find("#kn-search")
            search.fill("线下面签")
            expect(find(".kn-head")).to_contain_text("钱包等级")
            expect(find('#kn-body a[href="#assets/upgrade-limit"]')).to_be_visible()
            find("#kn-input").fill("023")
            find("#kn-probe button").click()
            expect(find("#kn-hit")).to_contain_text("升级钱包提额")
            expect(find("#kn-hit")).to_contain_text("人脸核验")
            find("#kn-input").fill("121")
            find("#kn-probe button").click()
            expect(find("#kn-hit")).to_contain_text("仅部分一类、二类")
            expect(find("#kn-hit")).to_contain_text("外网1")
            search.fill("035")
            expect(find(".kn-list button")).to_have_count(1)
            expect(find(".kn-head")).to_contain_text("允许手机号收款")
            find("#kn-input").fill("036")
            find("#kn-probe button").click()
            expect(find("#kn-hit .kn-steps")).to_contain_text("拒绝提示")
            expect(find("#kn-hit")).to_contain_text("receipt-switch-label")
            find("#kn-input").fill("通过转账验证小额免密")
            find("#kn-probe button").click()
            expect(find("#kn-hit")).to_contain_text("转账验密无法验证免密消费")
            if find("#kn-edit").count():
                find("#kn-edit").click()
                expect(find(".kn-edit textarea[name=expect]")).to_have_value(next(
                    r["expect"] for r in page.request.get(f"http://127.0.0.1:{port}/api/knowledge").json()["rules"] if r["id"] == "phone"))
                find(".kn-edit button[type=button]").click()
            search.fill("")
        if name == "devices":
            expect(find("#detectDevices")).to_be_enabled()
            expect(find("#calibrationInfo")).to_contain_text("配置检查通过")
            expect(find("#deviceModes button")).to_have_count(6)
            find("#deviceFind").fill("CASE-002")
            expect(find("#deviceList")).to_contain_text("SIT 专用")
            find("#deviceFind").fill("SMOKE-SETTINGS")
            expect(find("#deviceList")).to_contain_text("通用导航")
            find('[data-device-case="SMOKE-SETTINGS"]').click()
            find("main .crumb").click()
            expect(find("#deviceFind")).to_have_value("SMOKE-SETTINGS")
            find("#deviceFind").fill("")
        if name == "reports":
            expect(find('#reportShots option[value="gaps"]')).to_have_count(1)
        width_ok = find(".pane-body").evaluate("el => el.scrollWidth <= el.clientWidth + 1")
        assert width_ok, f"{name} 页面出现横向溢出"
    assert not errors, errors
    assert not unexpected, unexpected
    print("管理台只读验证通过，已检查总览、筛选、详情返回、搜索、手动刷新和窄屏布局。")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8090)
    args = parser.parse_args()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel="msedge", headless=True)
        try:
            verify(browser.new_page(viewport={"width": 1366, "height": 850}), args.port)
        finally:
            browser.close()
