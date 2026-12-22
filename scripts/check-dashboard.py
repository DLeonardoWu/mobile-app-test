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
    expect(find("main h1")).to_have_text("测试总览")
    expect(find(".metric")).to_have_count(4)
    cases = int(find(".ring strong").inner_text())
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
        if label == "待编写":
            expect(find("#covPending")).to_be_checked()
            if int(expected):
                groups = find("#covBlockers [data-blocker]")
                expect(groups.first).to_contain_text(f"全部 {expected}")
                counts = [int(t.rsplit(" ", 1)[1]) for t in groups.all_text_contents()[1:]]
                assert sum(counts) == int(expected), "待编写分组合计不一致"
                if groups.count() > 1:
                    group = groups.nth(1)
                    key = group.get_attribute("data-blocker")
                    group.click()
                    expect(find("#covRows .pager")).to_contain_text(f"共 {counts[0]} 条")
                    if key != "待分类":
                        expect(find("#covRows tbody tr").first).to_contain_text(key)
                    groups.first.click()
        else:
            expect(find("#covStage")).to_have_value("编号冲突")
        if int(expected):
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
    expect(find("main .hero")).to_contain_text(f"{cases} / {cases}")
    if cases:
        find("#caseScope").select_option("runnable")
        expect(find("main .run-one").first).to_be_visible()
        if find("main [data-sit]").count():
            find("main [data-sit]").first.click()
            expect(find("#sectionDialog")).to_contain_text("SIT 独立回归")
            expect(find("#sectionDialog [data-confirm-sit]").first).to_be_visible()
            find("#sectionDialog .chip").click()
            expect(find("#sectionDialog")).not_to_be_visible()
        find("#caseScope").select_option("section")
        if find("main [data-section]").count():
            find("main [data-section]").first.click()
            expect(find("#sectionDialog")).to_contain_text("未覆盖")
            expect(find("#sectionDialog [data-execute]")).to_be_visible()
            find("#sectionDialog .chip").click()
            expect(find("#sectionDialog")).not_to_be_visible()
        find("#caseScope").select_option("all")
        find("tr.click").first.press("Enter")
        find("main .crumb").wait_for()
        expect(find("main .case-tools")).to_be_visible()
        page.keyboard.press("Escape")
        expect(find("#caseScope")).to_be_visible()
        find("#caseScope").select_option("blocked")
        with page.expect_request(lambda req: req.url.endswith("/api/cases")
                                 and req.headers.get("x-mtest-refresh") == "1"):
            find("#refresh").click()
        expect(find("#caseScope")).to_have_value("blocked")

    tab("coverage")
    if find(".sections-info").count():
        for scope in ["runnable", "pairs", "section", "manual", "sit", "limited", "noReplay", "autoBlocked", "autoFailed", "receiptMissing"]:
            button = find(f'.sections-info button[onclick*="{scope}"]')
            if not button.count():
                continue
            value = int(button.inner_text().split()[-1])
            button.click()
            expect(find("#covProgress")).to_have_value(scope)
            expect(find("#covRows .pager")).to_contain_text(f"共 {value} 条")
            if scope == "receiptMissing" and value:
                expect(find('#covBlockers a[download]')).to_have_attribute("href", "/api/receipts/template?id=all")
                expect(find('#covRows a[download]').first).to_contain_text("下载本条空模板")
            if scope in ("autoBlocked", "autoFailed", "receiptMissing") and value:
                choices = find('#covBlockers [data-blocker]')
                expect(choices.first).to_contain_text(f"全部 {value}")
                labels = choices.all_inner_texts()[1:]
                assert sum(int(label.split()[-1]) for label in labels) == value
                for pos, label in enumerate(labels, 1):
                    choices.nth(pos).click()
                    expect(choices.nth(pos)).to_have_attribute("aria-pressed", "true")
                    expect(find("#covRows .pager")).to_contain_text(f"共 {label.split()[-1]} 条")
                    if scope in ("autoBlocked", "autoFailed"):
                        expect(find("#covRows tbody tr").first).to_contain_text(label.split()[0])
                    else:
                        expect(find("#covRows tbody tr").first).to_contain_text("历史凭证核对")
                choices.first.click()
                expect(find("#covRows .pager")).to_contain_text(f"共 {value} 条")
            if scope in ("autoFailed", "autoBlocked") and value:
                report = find("#covRows [data-latest-replay]").first
                run = report.get_attribute("data-latest-replay")
                report.click()
                find("main .crumb").wait_for()
                assert run in page.url
                find("main .crumb").click()
                expect(find("#covProgress")).to_have_value(scope)
        find("#covProgress").select_option("")
    samples = [r["sampleCheck"] for r in page.request.get(f"http://127.0.0.1:{port}/api/coverage").json()["rows"]
               if r.get("sampleCheck")]
    if samples:
        for scope, count in [
            ("packets", sum(s["family"] == "现金红包" for s in samples)),
            ("quickPay", sum(s["family"] == "钱包快付" for s in samples)),
            ("needsData", sum(not s["matched"] for s in samples)),
        ]:
            find("#covProgress").select_option(scope)
            if count:
                expect(find("#covRows .pager")).to_contain_text(f"共 {count} 条")
                expect(find("#covRows tbody tr").first).to_contain_text("联调凭证")
            else:
                expect(find("#covRows")).to_contain_text("没有符合条件的案例")
        find("#covProgress").select_option("")
    if find("#roundCard").count():
        find("#covLatest").check()
        if find("[data-script]").count():
            find("[data-script]").last.click()
            find(".crumb").click()
            expect(find("#covLatest")).to_be_checked()
        find(".target-filters").get_by_role("button", name="清空条件", exact=True).click()
        expect(find("#covLatest")).not_to_be_checked()
    page.keyboard.press("Control+k")
    find("#findText").fill("001")
    find("#findList button").first.wait_for()
    page.keyboard.press("Enter")
    expect(find("#covQuery")).to_have_value("1")
    expect(find("#covRows tbody tr")).to_have_count(1)

    tab("batch")
    expect(find("#launch")).to_be_disabled()
    find("#selectReady").click()
    find("#clearPicked").click()
    expect(find("#launch")).to_be_disabled()
    page.set_viewport_size({"width": 390, "height": 844})
    for name in ("overview", "cases", "coverage", "reports", "assets", "batch", "data", "studio", "team", "review", "devices"):
        tab(name)
        if name == "review":
            expect(find("#reviewGroup option")).to_have_count(28)
            find("#reviewFind").fill("095")
            find('[data-review-match="B01"]').first.click()
            expect(find("#reviewGroup")).to_have_value("B01")
            expect(find(".review-table tbody tr")).to_have_count(9)
            expect(find(".review-table [data-mark]")).to_have_count(9)
            expect(find("#reviewMarks")).to_contain_text("9 条真机核查记录")
            find("#reviewAfter").click()
            expect(find("#reviewGroup")).to_have_value("B02")
            comparison = find(".review-table tr").filter(has=find('[data-review-case="CASE-071"]')).locator("details")
            comparison.locator("summary").click()
            expect(comparison.locator("li").first).to_be_visible()
            expect(comparison).to_contain_text("预期")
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
