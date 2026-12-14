"""FitAI coach intent routing and validated schedule changes."""
import json
import re
from pathlib import Path
from typing import Literal

from pydantic import BaseModel
from beginner_plan import DAYS, PlanRevision, revision_reply

RULES = (Path(__file__).parent / "skills/coach-intent/SKILL.md").read_text(encoding="utf-8")


class Decision(BaseModel):
    action: Literal["clarify", "advice", "duration", "move", "goal", "cancel", "who"]
    reason: Literal["time", "fatigue", "other", "unknown"]
    weekday: int
    minutes: int
    destination: int
    goal: str
    ranked_ids: list[str]
    question: str


def respond(message, revision=None):
    result = {"answer": message, "sources": [], "beginner_plan": {"complete": False}}
    if revision:
        result["workout_revision"] = revision
    return result


def duration_change(choice, context):
    day = next((d for d in context["days"] if d["weekday"] == choice.weekday), None)
    if not day:
        return respond("你想調整原課表上的哪一天？")
    if not 20 <= choice.minutes <= 90:
        return respond("這一天想安排幾分鐘？目前支援 20～90 分鐘。")
    if choice.reason not in ("time", "fatigue", "other"):
        return respond("這次縮短訓練，主要是行程時間有限、身體較累，還是其他原因？")
    moves = {e["id"]: e for e in day["exercises"]}
    order = list(moves)
    if choice.reason == "time":
        order = list(dict.fromkeys([i for i in choice.ranked_ids if i in moves] + order))
    keep = order[:max(1, (choice.minutes - 8) // 6)]
    doses = {i: moves[i]["sets"] for i in keep}
    if choice.reason == "fatigue":
        budget = max(1, (sum(e["sets"] for e in moves.values()) + 1) // 2)
        keep = keep[:budget]
        doses = {i: 1 for i in keep}
        while sum(doses.values()) < budget:
            available = [i for i in keep if doses[i] < moves[i]["sets"]]
            if not available:
                break
            for i in available[:budget-sum(doses.values())]:
                doses[i] += 1
    if not doses:
        return respond("這天沒有可調整的動作，請先查看目前課表。")
    detail = "、".join(f"{moves[i]['name']} {n} 組" for i, n in doses.items())
    why = {"time": "依目標優先安排動作", "fatigue": "依疲勞降低工作組數",
           "other": "依你的偏好精簡當天安排，沿用課表的動作順序"}[choice.reason]
    return respond(f"週{DAYS[choice.weekday]}調整為 {choice.minutes} 分鐘，{why}。安排為「{detail}」。",
                   {"minutes": {choice.weekday: choice.minutes}, "day_doses": doses, "focus_day": choice.weekday})


# Keep the proposed duration change alongside the clarification that produced it.
DAY = re.compile(r"(?:禮拜|星期|週|周)([一二三四五六日天])")
MINUTES = re.compile(r"(\d{1,3})\s*分鐘")
DEFAULT_WORDS = re.compile(r"請幫我|依照|按照|根據|那就|幫我|你來|讓你|教練|直接|目前|原本|原來|現有|既有|課表|安排|訓練|目標|時間|調整|分配|決定|可以|就好|即可|[好請就你照依按原的來和與及跟做去吧，、。！!\s]")
REASON = {"time": r"趕時間|趕上課|時間不夠|行程太滿|要上課|趕上班",
          "fatigue": r"疲勞|太累|比較累|很累|恢復不足",
          "other": r"想偷懶|想輕鬆|懶得練|想簡單"}


REASON_REPLY = re.compile(
    r"(?:主要是|因為|是|想要|想)?(?:降低|減少|減輕)?"
    r"(疲勞|疲累|太累|比較累|很累|恢復不足|時間不夠|時間不足|時間有限|趕時間|要上課|趕上班)[。！!]?"
)
READ_ONLY = re.compile(r"夠嗎|夠不夠|為什麼|想知道|想了解|假如|如果|先不要|先別|不要改")
EDIT_TIME = re.compile(r"縮短|改短|改成|改為|調短|調整.*(?:分鐘|時長|時間)|幫我改.*(?:分鐘|時長|時間)")


def duration_fields(text):
    days = set(DAY.findall(text))
    times = set(MINUTES.findall(text))
    reason_keys = [key for key, pattern in REASON.items() if re.search(pattern, text)]
    return {
        "weekday": DAYS.index(days.pop().replace("天", "日")) if len(days) == 1 else -1,
        "minutes": int(times.pop()) if len(times) == 1 else -1,
        "reason": reason_keys[0] if len(reason_keys) == 1 else "unknown",
    }


def finish_duration(state, context):
    if not context["days"]:
        return respond("請先生成一份週課表，再選擇要調整的訓練日。")
    day = state["weekday"]
    label = f"週{DAYS[day]}" if day in range(7) else "這天"
    acknowledged = {"fatigue": "了解，這次要降低疲勞。", "time": "了解，這次是時間有限。",
                    "other": "了解，這次你想練得簡單一點。"}.get(state["reason"], "")
    if day not in {d["weekday"] for d in context["days"]}:
        prompt = "想調整課表上的哪個訓練日？"
    elif state["reason"] not in REASON:
        prompt = f"{label}縮短訓練，主要是時間不夠，還是想降低疲勞？"
    elif state["minutes"] not in range(20, 91):
        prompt = f"{label}想改成幾分鐘？目前支援 20～90 分鐘。"
    elif not state.get("authorized", True):
        prompt = f"要把{label}的課表實際改成 {state['minutes']} 分鐘嗎？"
    else:
        choice = Decision(action="duration", weekday=day, minutes=state["minutes"], reason=state["reason"],
                          ranked_ids=state.get("ranked_ids", []), goal="", destination=-1, question="")
        return duration_change(choice, context)
    return {**respond(acknowledged + prompt), "pending": state}


def continuation(question, context):
    history = context.get("history") or []
    if not history:
        return None
    last = history[-1]
    offer = last.get("coach", "")
    state = last.get("pending")
    if not isinstance(state, dict):
        if not (EDIT_TIME.search(offer) and ("時間不夠" in offer or "依照現有課表" in offer)):
            return None
        state = duration_fields(offer)
        # Both alternatives in a question are options, not a selected reason.
        if "時間不夠" in offer and "疲勞" in offer:
            state["reason"] = "unknown"
        for turn in reversed(history):
            user = turn.get("user", "")
            if turn is not last and turn.get("pending") is None and not EDIT_TIME.search(turn.get("coach", "")):
                break
            if EDIT_TIME.search(user) or READ_ONLY.search(user):
                for key, value in duration_fields(user).items():
                    if state[key] in (-1, "unknown"):
                        state[key] = value
                state["authorized"] = bool(EDIT_TIME.search(user) and not READ_ONLY.search(user))
                break
        state.setdefault("authorized", False)
    else:
        state = dict(state)
    text = question.strip()
    reason = REASON_REPLY.fullmatch(text)
    minutes = re.fullmatch(r"(?:那就|改成|改為|剩|大約|大概)?\s*(\d{1,3})\s*(?:分鐘|分)?[。！!]?", text)
    weekday = DAY.fullmatch(text)
    delegated = not DEFAULT_WORDS.sub("", text) and re.search(r"調整|安排|決定|分配", text)
    # A changed preference is meaningful even when it rejects both suggested reasons.
    preference = re.fullmatch(r"(?:都不是|都沒有)?[，,、\s]*(?:只是|單純|今天|就)?(?:想偷懶|想輕鬆(?:一點)?|想簡單(?:一點)?)[。！!]?", text)
    # Accept a natural follow-up naming the requested duration, without guessing the day.
    plan_reply = re.fullmatch(
        r"(?:沒關係[，,\s]*)?(?:那就|請|幫我|請幫我)?(?:制定|安排|排|改|做)(?:一個|成|到)?"
        r"(?:(?:禮拜|星期|週|周)[一二三四五六日天]的?)?(\d{1,3})\s*分鐘(?:的)?(?:訓練計[畫劃]|課表|訓練)?(?:就好|即可)?[。！!]?", text)
    correction = re.fullmatch(r"(?:那|請|幫我)?把((?:週|周|禮拜|星期)[一二三四五六日天])的?改成(\d{1,3})\s*分鐘(?:就好)?[。！!]?", text)
    if preference:
        state["reason"] = "other"
    elif correction or plan_reply:
        state.update({k:v for k,v in duration_fields(text).items() if v not in (-1,"unknown")})
        state["authorized"] = True
    elif reason:
        state["reason"] = "time" if re.search(r"時間|上課|上班", reason[1]) else "fatigue"
    elif minutes:
        state["minutes"] = int(minutes[1])
    elif weekday:
        state["weekday"] = DAYS.index(weekday[1].replace("天", "日"))
    elif delegated or ("實際改成" in offer and text in ("是", "好", "確定", "可以", "確認修改")):
        state["authorized"] = True
    else:
        return None
    return finish_duration(state, context)


def route(client, model, question, context):
    # A single explicit request opens a task with facts supplied by the user.
    if re.fullmatch(r"(?:我想|想|請|幫我|我想要)?縮短(?:禮拜|星期|週|周)[一二三四五六日天]的?訓練(?:時間|時長)[。！!]?", question.strip()):
        return finish_duration({**duration_fields(question), "authorized": True}, context)
    confirmed = continuation(question, context)
    if confirmed:
        return confirmed
    packet = json.dumps({"question": question, **context}, ensure_ascii=False)
    instruction = RULES + """
先閱讀整段 history。沿用使用者親自指定的日期和原因；助理猜的日期不能覆寫使用者的選擇。使用者明確更正優先於先前內容。單純想精簡或偷懶屬 other。
回傳符合 schema 的 JSON。weekday、destination 週一為 0、週日為 6，未知填 -1。minutes 未知填 -1。
clarify 是追問，question 填單一自然問題。advice 是唯讀查詢、比較、替代或訓練建議。
duration 只用於明確要求或已明確要求且正在補充原因的改時長；純詢問原因已知時選 advice。
move/goal 只用於明確要求移日或改目標。who 限 WHO 有氧知識問題。cancel 用於撤回提議。
ranked_ids 僅列該日現有動作 ID，依目標、器材與時間排列，其他欄位無關時用空字串、空陣列或 unknown。"""
    schema = Decision.model_json_schema()
    schema["additionalProperties"] = False
    output = client.responses.create(model=model, instructions=instruction, input=packet,
        text={"format": {"type": "json_schema", "name": "coach_intent", "strict": True, "schema": schema}},
        max_output_tokens=600)
    choice = Decision.model_validate_json(output.output_text)
    history = context.get("history") or []
    pending = history[-1].get("pending") if history else None
    if choice.action in ("duration", "clarify") and isinstance(pending, dict) and not READ_ONLY.search(question):
        fields = duration_fields(question)
        if len(set(DAY.findall(question))) <= 1 and (
            fields["minutes"] != -1 or fields["reason"] != "unknown" or choice.action == "duration"
        ) and not re.search(r"不想|不用|取消|別改|受傷|痛|[嗎？?]", question):
            merged = dict(pending)
            for key, value in fields.items():
                if value not in (-1, "unknown"):
                    merged[key] = value
            if choice.action == "duration" and choice.reason != "unknown" and merged["reason"] == "unknown":
                merged["reason"] = choice.reason
            return finish_duration(merged, context)
    # A direct question about adequacy is read-only even if classification drifts.
    if choice.action in ("duration", "move", "goal") and any(
        phrase in question for phrase in ("夠嗎", "夠不夠", "足夠嗎", "為什麼")
    ):
        if choice.reason == "unknown" and "為什麼" not in question:
            return respond("你想單純了解訓練效果，還是因為當天趕時間或比較疲勞？")
        choice.action = "advice"
    if choice.action == "who":
        return None
    if choice.action == "cancel":
        return respond("好，保留目前課表，這個修改提議已取消。")
    if choice.action == "clarify":
        result = respond(choice.question or "你想了解目前安排，還是想改動課表？")
        if EDIT_TIME.search(question) and not READ_ONLY.search(question) and not re.search(r"[?？嗎]|不累|不疲勞|不用|不要", question):
            fields = duration_fields(question)
            return finish_duration({**fields, "ranked_ids": choice.ranked_ids, "authorized": True}, context)
        return result
    if choice.action == "advice":
        answer = client.responses.create(model=model, instructions=RULES + """
用繁體中文回答當句問題。只提供說明或下一步建議。依輸入資料列出實際動作或替代選項；
區分已存紀錄和使用者自述。缺少的資訊不可編造。不要聲稱已變更課表或保存紀錄。""",
            input=packet, max_output_tokens=650)
        if not answer.output_text.strip():
            raise ValueError("Empty coach response")
        return respond(answer.output_text.strip())
    if not context["days"]:
        return respond("要實際調整訓練日，請先按「生成課表」建立可調整的週課表。")
    if choice.action == "duration":
        if choice.reason == "other" and duration_fields(question)["reason"] != "other":
            return respond("除了時間和疲勞，這次調整最需要顧及什麼？")
        return finish_duration({"weekday": choice.weekday, "minutes": choice.minutes, "reason": choice.reason,
                                "ranked_ids": choice.ranked_ids, "authorized": True}, context)
    schedule = {d["weekday"]: d["minutes"] for d in context["days"]}
    revision = PlanRevision(weekdays=list(schedule), schedule=schedule)
    if choice.action == "move":
        if choice.weekday not in schedule or not 0 <= choice.destination < 7:
            return respond("想把哪個原訓練日移到哪一天？")
        command = f"週{DAYS[choice.weekday]}改到週{DAYS[choice.destination]}"
    else:
        command = "目標改成" + choice.goal
    return revision_reply(revision, command)
