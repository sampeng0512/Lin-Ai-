"""Collect the information needed for a beginner training plan."""

import json
import re
import unicodedata
from pathlib import Path
from typing import Annotated

from pydantic import BaseModel, Field

QUESTIONS = (
    ("主要目標", "你最想透過訓練改善什麼？"),
    ("過往運動", "以前做過哪些運動？最近還有規律做嗎？沒有的話可以直接說沒有。"),
    ("重訓經驗", "你做過哪些重訓動作？有記過重量和次數嗎？"),
    ("訓練時段", "下週哪幾天能去？每一天各有幾分鐘？例如週二 40 分鐘、週六 60 分鐘。"),
    ("運動限制", "目前有沒有動作會痛，或有被告知要避免的運動？"),
)


EXERCISES = {
    item["id"]: item
    for item in json.loads(Path(__file__).with_name("beginner_exercises.json").read_text(encoding="utf-8"))
}
DAYS = "一二三四五六日"
DAY_CODES = str.maketrans("1234567天", "一二三四五六日日")
DAY_PREFIX = re.compile(r"星期|禮拜|週|周")
DAY_SEPARATOR = re.compile(r"[\s、，,。；;｜/及和與]+")
DAY_SUFFIX = re.compile(r"(?:每天|每次|每一[天次]|各|都|可以|能|可|去|練)+$")
DURATION = re.compile(r"(\d+)\s*(?:分鐘|分鍾|分)(?!鐘)|([12]|一|二|兩)\s*(?:個)?小時")
NO_RESTRICTIONS = {"沒有", "無", "沒有運動限制", "沒有任何限制", "沒有不舒服", "目前沒有", "都沒有", "沒有受傷", "無限制"}


def training_slots(text: str) -> list[tuple[int, int]]:
    text = unicodedata.normalize("NFKC", text)
    slots = {}
    start = 0
    for match in DURATION.finditer(text):
        day_text = text[start:match.start()]
        day_text = re.sub(r"^\s*(?:我|這週|下[週周]|下星期|下禮拜)+", "", day_text)
        day_text = DAY_SEPARATOR.sub("", DAY_PREFIX.sub("", day_text))
        day_text = DAY_SUFFIX.sub("", day_text)
        day_text = day_text.translate(DAY_CODES)
        if not re.fullmatch(f"[{DAYS}]+", day_text):
            return []
        minutes, hours = match.groups()
        duration = int(minutes) if minutes else {"1": 60, "一": 60, "2": 120, "二": 120, "兩": 120}[hours]
        for day in day_text:
            weekday = DAYS.index(day)
            if weekday in slots or not 20 <= duration <= 90:
                return []
            slots[weekday] = duration
        start = match.end()
    if DAY_SEPARATOR.sub("", text[start:]):
        return []
    return sorted(slots.items())


def exercise_options(exercise_id: str) -> list[dict]:
    exercise = EXERCISES[exercise_id]
    alternatives = {
        "vertical": ["row"],
        "squat": ["sit"],
        "sit": ["squat"],
    }
    patterns = [exercise["pattern"], *alternatives.get(exercise["pattern"], [])]
    options = sorted(
        (
            (patterns.index(record["pattern"]), record["plan_priority"], index, record)
            for index, record in enumerate(EXERCISES.values())
            if record["plan_priority"] is not None and record["id"] != exercise_id
            and record["pattern"] in patterns
        ),
        key=lambda candidate: candidate[:3],
    )
    return [record for _, _, _, record in options]


def plan_exercise(record: dict) -> dict:
    easy_doses = {
        "one_leg_stand": (2, 5, 10, 60, "秒／側"),
        "step_up": (2, 5, 5, 60, "下／側"),
        "sit_stand": (2, 5, 8, 60, "下"),
    }
    unweighted = record["id"] in easy_doses
    sets, minimum, maximum, rest, count_unit = easy_doses.get(
        record["id"], (2, 8, 12, 90, "下／側" if record["id"] == "book-5" else "下")
    )
    return {
        "id": record["id"], "name": record["name"], "equipment": record["equipment"],
        "source": record["source"], "url": record.get("url", ""),
        "cues": [record["start"], record["movement"], record["return_cue"]],
        "sets": sets, "min": minimum, "max": maximum, "rest": rest,
        "countUnit": count_unit, "weighted": not unweighted,
        "weightUnit": "公斤／手" if "啞鈴" in record["equipment"] else "公斤",
    }


def first_week(goal: str, slots: list[tuple[int, int]]) -> tuple[str, list[dict], list[dict]]:
    shoulder_back = any(word in goal for word in ("肩", "背", "倒三角"))
    function = (
        ("step_up", "上樓", "爬樓", "階梯", "樓梯"),
        ("sit_stand", "起身", "站起", "坐站"),
        ("one_leg_stand", "平衡", "走路更穩", "單腳"),
    )
    priority = next((item[0] for item in function if any(word in goal for word in item[1:])), None)
    def candidate(pattern: str, alternate: bool = False) -> str:
        eligible = sorted(
            (entry for entry in EXERCISES.values()
             if entry["pattern"] == pattern and entry["plan_priority"] is not None),
            key=lambda entry: entry["plan_priority"],
        )
        selected = 1 if alternate and len(eligible) > 1 else 0
        return eligible[selected]["id"]

    upper_patterns = ["vertical", "row", "push", "lateral"] if shoulder_back else ["push", "vertical", "row", "overhead"]
    if any(term in goal for term in ("手臂", "二頭", "三頭")):
        upper_patterns.extend(["curl", "triceps"])
    lower_patterns = ["squat", "leg_curl", "calf", "core"]
    lower = [candidate(pattern) for pattern in lower_patterns]
    if priority:
        lower.insert(0, priority)
    full = lower[:1] + [candidate(upper_patterns[0]), candidate("push" if shoulder_back else "row")] + lower[1:]
    if shoulder_back:
        full.append(candidate("lateral"))
    lower_focus = bool(re.search(r"臀腿|腿部|下肢|臀部|練腿|練臀|腿跟臀|腿和臀", goal))
    split = len(slots) == 4
    lines = [
        "第一週健身房課表",
        "器材依一般健身房配置。每天先留 5 分鐘熱身，並留時間試重與換器材。",
        "起始重量：沒有同動作、同器材的確切紀錄時，先用輕重量試做，做到目標次數仍能穩定控制且有餘裕，再把重量記下。第一週沿用可完成的重量。",
    ]
    if shoulder_back:
        lines.append("安排重點：肩背優先，以背部下拉／划船和肩部側平舉為重點，保留胸部與下肢訓練。")
    if priority:
        lines.append(f"安排重點：優先練習「{EXERCISES[priority]['name']}」，呼應你想改善的日常動作。")
    if lower_focus:
        lines.append("安排重點：優先安排下肢訓練。")
    used = {}
    days = []
    for index, (weekday, minutes) in enumerate(slots):
        label = "全身"
        choices = full
        if split:
            if index % 2 == (1 if lower_focus else 0):
                label = "上肢"
                patterns = upper_patterns
                if shoulder_back and index == 2:
                    patterns = ["row", "lateral", "push", "vertical", *upper_patterns[4:]]
                choices = [candidate(pattern, alternate=index == 2) for pattern in patterns]
            else:
                label, choices = "下肢", lower
        # Reserve 8 minutes for warm-up and transitions, then budget 6 per exercise.
        selected = choices[:(minutes - 8) // 6]
        day_exercises = []
        for exercise_id in selected:
            planned = plan_exercise(EXERCISES[exercise_id])
            planned["alternatives"] = [
                plan_exercise(record) for record in exercise_options(exercise_id)
                if record["id"] not in selected
            ]
            day_exercises.append(planned)
        days.append({"weekday": weekday, "label": label, "minutes": minutes, "exercises": day_exercises})
        lines.append(f"\n週{DAYS[weekday]}｜{minutes} 分鐘上限｜{label}")
        for number, id in enumerate(selected, 1):
            item = EXERCISES[id]
            used[id] = {"id": id, "title": item["source"], "url": item.get("url", "")}
            if id == "one_leg_stand":
                dose = "每側 2 次 × 5–10 秒｜組間休息 60 秒｜徒手"
            elif id == "step_up":
                dose = "2 組 × 每側 5 下｜組間休息 60 秒｜徒手"
            elif id == "sit_stand":
                dose = "2 組 × 5–8 下｜組間休息 60 秒｜徒手"
            else:
                dose = "2 組 × 8–12 下｜組間休息 90 秒｜首次試重"
            lines.append(f"{number}. {item['name']}（{item['equipment']}）｜{dose} [{id}]")
    lines.append("\n首次操作提示")
    for id in used:
        item = EXERCISES[id]
        lines.append(f"{item['name']}：{item['start']}{item['movement']}{item['return_cue']}")
    lines.append("\n做完記下器材、重量、各組次數，以及哪一步卡住。")
    return "\n".join(lines), list(used.values()), days


class PlanRevision(BaseModel):
    weekdays: list[Annotated[int, Field(ge=0, le=6)]] = Field(default_factory=list, max_length=7)
    legacy_workout: str = Field(default="", max_length=20000)
    schedule: dict[int, int] = Field(default_factory=dict, max_length=7)
    focus_pending: bool = False


class IntakeState(BaseModel):
    answers: list[Annotated[str, Field(min_length=1, max_length=500)]] = Field(default_factory=list, max_length=len(QUESTIONS) - 1)
    revision: PlanRevision | None = None



LEGACY_DAY = re.compile(r"^週([一二三四五六日])｜(\d+) 分鐘上限｜(上肢|下肢|全身)$")
LEGACY_EXERCISE = re.compile(r"^\d+\. .* \[([a-z0-9_-]+)\]$")
REVISION_DAY = re.compile(r"(?:星期|禮拜|週|周)\s*([一二三四五六日天1-7])")
WEIGHT_QUESTION = re.compile(r"重量(?!訓練)|試重|幾公斤|多重")
PAIN_REPORT = re.compile(r"疼痛|會痛|很痛|不舒服|受傷")
WEIGHT_TIP = (
    "同一動作和器材已有紀錄時，先看上次實際重量與次數。沒有紀錄時，展開動作卡，"
    "從輕重量試做到目標次數下限。動作穩且還有餘裕就先記下；做不到或動作不穩就降一級。"
)


def legacy_workout_days(workout: str) -> list[dict]:
    days = []
    for line in workout.splitlines():
        match = LEGACY_DAY.fullmatch(line)
        if match:
            weekday, minutes, label = match.groups()
            days.append({"weekday": DAYS.index(weekday), "minutes": int(minutes), "label": label, "exercises": []})
        elif match := LEGACY_EXERCISE.fullmatch(line):
            exercise_id = match.group(1)
            if days and exercise_id in EXERCISES:
                days[-1]["exercises"].append(plan_exercise(EXERCISES[exercise_id]))
    for day in days:
        used = {exercise["id"] for exercise in day["exercises"]}
        for exercise in day["exercises"]:
            exercise["alternatives"] = [
                plan_exercise(record) for record in exercise_options(exercise["id"])
                if record["id"] not in used
            ]
    return [day for day in days if day["exercises"]]


# Use the exercise catalog's movement patterns to select progression candidates.
PROGRESSION_REGIONS = (
    ("背部", r"背部|背肌|練背|上背|闊背|背闊|加強背|背的強度", {"row", "vertical"}),
    ("胸部", r"胸部|胸肌|練胸", {"push", "fly"}),
    ("肩部", r"肩部|肩膀|肩肌|練肩|三角肌", {"overhead", "lateral", "upright"}),
    ("手臂", r"手臂", {"curl", "triceps", "forearm"}),
    ("二頭肌", r"二頭", {"curl"}),
    ("三頭肌", r"三頭", {"triceps"}),
    ("下肢", r"下肢|臀腿|腿部|練腿", {"squat", "hinge", "leg_curl", "leg_extension", "calf", "step"}),
    ("臀部", r"臀部|臀肌|練臀", {"squat", "hinge", "step"}),
)


def revision_reply(revision: PlanRevision, question: str) -> dict:
    text = unicodedata.normalize("NFKC", question)
    legacy_days = legacy_workout_days(revision.legacy_workout)
    existing_days = set(revision.weekdays or [day["weekday"] for day in legacy_days])
    schedule = {day: minutes for day, minutes in revision.schedule.items()
                if day in existing_days and 20 <= minutes <= 90}
    if not schedule:
        schedule = {day["weekday"]: day["minutes"] for day in legacy_days}
    def follow_up(answer: str, focus_pending: bool = False) -> dict:
        return {"answer": answer, "sources": [], "beginner_plan": {"complete": False},
                "revision_followup": {"focus_pending": focus_pending}}

    if PAIN_REPORT.search(text):
        return follow_up("你提到疼痛或不適，先停止引發不適的動作。這次保留你的課表。")
    if re.search(r"(?:先別|不要|不用|不想)(?:再)?(?:改|換|重排)", text):
        return follow_up("這次先保留目前課表。你也可以直接問我課表或試重的做法。")


    regions = [(name, patterns) for name, alias, patterns in PROGRESSION_REGIONS
               if re.search(alias, text)]
    progress_request = re.search(r"加強|拉高|提高|提升|加重|增強|更有挑戰", text)
    if re.search(r"(?:不要|不用|不想|先別|別)(?:再)?(?:加強|拉高|提高|提升|加重|增強)", text):
        return follow_up("好，先維持目前的訓練強度。")
    day_match = REVISION_DAY.search(text)
    if regions and progress_request and not (day_match and DURATION.search(text)):
        weekday = DAYS.index(day_match[1].translate(DAY_CODES)) if day_match else None
        if weekday is not None and weekday not in existing_days:
            return follow_up(f"週{DAYS[weekday]}沒有排課。你想調整哪一天的訓練？")
        label = "、".join(name for name, _ in regions)
        patterns = set.union(*(patterns for _, patterns in regions))
        ids = [item["id"] for item in EXERCISES.values() if item["pattern"] in patterns]
        return {
            "answer": f"我會依你課表上的{label}動作和實際訓練紀錄，逐項說明下一次怎麼練。",
            "sources": [], "beginner_plan": {"complete": True},
            "workout_revision": {"progress_region": {"label": label, "ids": ids, "weekday": weekday}, "legacy_days": legacy_days},
        }

    move = re.search(
        r"(?:星期|禮拜|[週周])([一二三四五六日天1-7])\s*(?:那天)?(?:改到|移到|調到|換到|挪到|移去)\s*(?:星期|禮拜|[週周])([一二三四五六日天1-7])",
        text,
    )
    if move and not DURATION.search(text):
        old_day, new_day = (DAYS.index(day.translate(DAY_CODES)) for day in move.groups())
        if old_day not in existing_days or new_day in existing_days:
            return follow_up("要移動的日期必須原本有課，新的日期要是空的。你想把哪一天移到哪一天？")
        return {
            "answer": f"把週{DAYS[old_day]}的訓練移到週{DAYS[new_day]}，沿用那一天的動作和時間。",
            "sources": [], "beginner_plan": {"complete": True},
            "workout_revision": {"move": {"from": old_day, "to": new_day}, "legacy_days": legacy_days},
        }

    goal = re.search(r"(?:重點|目標)(?:想)?(?:改成|改為|放在|換成|是)\s*(.+)|(?:我想|想要|改成|多練|加強|優先練)(?:先)?(?:練)?(?:我的|我想練的)?(臀腿|腿跟臀部?|腿和臀部?|臀部|腿部|下肢|腿|肩背|肩膀和背部|肩膀|上肢|手臂|胸部|胸|背部|背|平衡|爬樓梯|上樓梯|增肌)", text)
    chosen_goal = next((part for part in goal.groups() if part), None) if goal else None
    if revision.focus_pending and not chosen_goal:
        named = re.fullmatch(r"(?:以)?(臀腿|下肢|腿部|肩背|上肢|手臂|胸部|背部|平衡|爬樓梯|增肌)(?:為主)?[。.!！]?", text.strip())
        if named:
            chosen_goal = named[1]
    if chosen_goal and not REVISION_DAY.search(text):
        if not re.search(r"臀|腿|下肢|肩|上肢|背|胸|手臂|二頭|三頭|平衡|樓梯|起身|增肌", chosen_goal):
            return follow_up("你想換成哪個具體訓練重點？例如臀腿、肩背或爬樓梯。", True)
        if not 2 <= len(schedule) <= 4:
            return follow_up("我需要原課表的訓練日和時間，才能保留你的時段重排。")
        workout, sources, days = first_week(chosen_goal, sorted(schedule.items()))
        return {
            "answer": f"沿用原本的訓練日和時間，改以「{chosen_goal}」為主重新排課。",
            "sources": sources, "beginner_plan": {"complete": True},
            "workout_revision": {"replacement": {"days": days, "workout": workout, "goal": chosen_goal}},
        }

    if re.search(r"換(?:個|一份|套)?課表|重排|換訓練|換動作|換計畫", text) and not REVISION_DAY.search(text):
        times = "、".join(f"週{DAYS[day]} {minutes} 分鐘" for day, minutes in sorted(schedule.items()))
        opening = f"你現在是 {times}。" if times else "我已找到你存的課表。"
        return follow_up(opening + "這次想換訓練重點，還是只換某一天的動作？例如「想改成臀腿為主」或「週四滑輪下拉想換掉」。", True)

    changes = {}
    wants_weight = bool(WEIGHT_QUESTION.search(text))
    dates = list(REVISION_DAY.finditer(text))
    answer = ""
    if not existing_days:
        answer = "讀不到已存課表的訓練日，請先開啟一份已存課表。"
    else:
        for index, date in enumerate(dates):
            end = dates[index + 1].start() if index + 1 < len(dates) else len(text)
            durations = list(DURATION.finditer(text, date.end(), end))
            if len(durations) != 1:
                if re.search(r"換|器材|取消", text):
                    weekday = DAYS.index(date[1].translate(DAY_CODES))
                    if weekday in existing_days:
                        return {
                            "answer": f"已帶你到週{DAYS[weekday]}。展開當天的器材替代選項，就能只換那一天的動作。",
                            "sources": [], "beginner_plan": {"complete": True},
                            "workout_revision": {"focus_day": weekday, "legacy_days": legacy_days},
                        }
                answer = "你想改這一天的時長，還是移到其他天？例如「週四改成 30 分鐘」或「週四移到週六」。"
                break
            weekday = DAYS.index(date[1].translate(DAY_CODES))
            minutes, hours = durations[0].groups()
            duration = int(minutes) if minutes else (60 if hours in ("1", "一") else 120)
            if weekday not in existing_days or weekday in changes or not 20 <= duration <= 90:
                answer = "請指定原課表上的訓練日，並填每次 20～90 分鐘，例如「週四改成 30 分鐘」。"
                break
            changes[weekday] = duration
        if not answer and not (changes or wants_weight or text.strip() in ("開啟紀錄", "開啟試重與紀錄")):
            answer = "我已找到你的課表。你現在最想解決的是時間不夠、器材不能用，還是想換訓練重點？"
    if answer:
        return follow_up(answer, revision.focus_pending)
    summary = "、".join(f"週{DAYS[day]} {duration} 分鐘" for day, duration in sorted(changes.items()))
    answer = f"已指定調整：{summary}。縮短時會優先保留排在前面的動作。" if changes else "已找到你的週課表。"
    if wants_weight:
        answer += "\n\n" + WEIGHT_TIP
    return {
        "answer": answer, "sources": [],
        "beginner_plan": {"complete": True},
        "workout_revision": {
            "minutes": changes,
            "legacy_days": legacy_days,
        },
    }


def intake_reply(state: IntakeState, question: str) -> dict:
    if state.revision is not None:
        return revision_reply(state.revision, question)
    if len(state.answers) == 3:
        slots = training_slots(question)
        if not 2 <= len(slots) <= 4:
            return {
                "answer": "請再確認每週 2～4 天，並填每次 20～90 分鐘。例如：週一週二各 60 分鐘，週四週五各 30 分鐘。",
                "sources": [],
                "beginner_plan": {"answers": state.answers, "complete": False},
            }
    answers = [*state.answers, question]
    complete = len(answers) == len(QUESTIONS)

    sources = []
    plan = None
    days = []
    if complete:
        summary = "\n".join(
            f"{label}　{answer}"
            for (label, _), answer in zip(QUESTIONS, answers)
        )
        restriction = re.sub(r"[\s。.!！]", "", question)
        slots = training_slots(answers[3])
        if restriction in NO_RESTRICTIONS and 2 <= len(slots) <= 4:
            schedule = "、".join(f"週{DAYS[day]} {minutes} 分鐘" for day, minutes in slots)
            plan, sources, days = first_week(answers[0], slots)
            answer = f"已整理你的排課需求\n\n{summary}\n\n排課採用：{schedule}\n\n{plan}"
        else:
            answer = f"已整理你的排課需求\n\n{summary}\n\n請先確認運動限制和可訓練時段，再開始排課。"
    else:
        answer = QUESTIONS[len(answers)][1]

    return {
        "answer": answer,
        "sources": sources,
        "workout": plan,
        "workout_days": days,
        "beginner_plan": {"answers": answers, "complete": complete},
    }
