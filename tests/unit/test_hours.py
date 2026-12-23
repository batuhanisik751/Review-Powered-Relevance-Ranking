import pytest

from engine.hours import WEEK, open_minutes

MO, TU, WE, TH, FR, SA, SU = (day * 1440 for day in range(7))
ALL = (MO, TU, WE, TH, FR, SA, SU)


def at(day, start, end):
    """A range of the week from "HH:MM" to "HH:MM", counted from the start of `day`."""

    def minutes(clock):
        hour, minute = clock.split(":")
        return int(hour) * 60 + int(minute)

    return (day + minutes(start), day + minutes(end))


# Texts as people write them on OpenStreetMap, most of them shortened.
@pytest.mark.parametrize(
    ("text", "week"),
    [
        ("Mo-Su 11:00-23:00", [at(d, "11:00", "23:00") for d in ALL]),
        ("11:00-23:00", [at(d, "11:00", "23:00") for d in ALL]),  # no weekday: every day
        # A day no rule names is closed.
        ("Mo-Fr 08:00-17:00", [at(d, "08:00", "17:00") for d in (MO, TU, WE, TH, FR)]),
        # Several ranges in a day, spaces or none.
        ("Mo 11:30-14:30, 17:00-22:00", [at(MO, "11:30", "14:30"), at(MO, "17:00", "22:00")]),
        ("Mo 11:30 - 14:30,17:00-22:00", [at(MO, "11:30", "14:30"), at(MO, "17:00", "22:00")]),
        ("Mo,We 8:00-9:30", [at(MO, "8:00", "9:30"), at(WE, "8:00", "9:30")]),
        ("Mo: 08:00-09:00;", [at(MO, "08:00", "09:00")]),
        # A later rule replaces the days it names...
        ("Mo-Su 11:00-22:00; Tu off", [at(d, "11:00", "22:00") for d in ALL if d != TU]),
        ("Mo-Tu 09:00-12:00; Tu 10:00-18:00", [at(MO, "09:00", "12:00"), at(TU, "10:00", "18:00")]),
        ("Mo-Tu 09:00-12:00; Tu closed", [at(MO, "09:00", "12:00")]),
        # ...and after a comma it adds to them.
        (
            "Mo-Tu 09:00-12:00, Tu 15:00-18:00",
            [at(MO, "09:00", "12:00"), at(TU, "09:00", "12:00"), at(TU, "15:00", "18:00")],
        ),
        # Overlapping and touching ranges are one.
        ("Mo 09:00-12:00,11:00-15:00,15:00-16:00", [at(MO, "09:00", "16:00")]),
        # Around the clock.
        ("24/7", [(0, WEEK)]),
        ("Mo-Su 00:00-24:00", [(0, WEEK)]),
        ("24/7; PH off", [(0, WEEK)]),
        ("off", []),
        ("Mo-Fr closed; Sa-Su closed", []),
        # An end with "or later": the end it gives.
        ("Mo 17:00-22:00+", [at(MO, "17:00", "22:00")]),
        # Public holidays are left to the site.
        ("Mo 08:00-15:00; PH off", [at(MO, "08:00", "15:00")]),
        ("Su,PH 10:00-20:00", [at(SU, "10:00", "20:00")]),
        ("PH 10:00-14:00; Mo 08:00-15:00", [at(MO, "08:00", "15:00")]),
    ],
)
def test_reads_the_week(text, week):
    assert open_minutes(text) == week


def test_a_day_range_can_run_past_sunday():
    assert open_minutes("Sa-Mo 10:00-12:00") == [at(d, "10:00", "12:00") for d in (MO, SA, SU)]


def test_the_latest_night_it_believes_ends_at_four():
    for text in ("Fr 08:00-04:00", "Fr 08:00-28:00"):
        assert open_minutes(text) == [(FR + 480, SA + 240)]


@pytest.mark.parametrize("text", ["Fr 20:00-02:00", "Fr 20:00-26:00"])
def test_a_night_past_midnight_ends_the_next_morning(text):
    assert open_minutes(text) == [(FR + 1200, SA + 120)]


def test_midnight_as_an_end_is_the_end_of_the_day():
    assert open_minutes("Tu 17:00-00:00") == [at(TU, "17:00", "24:00")]


def test_sunday_night_runs_into_monday_morning():
    assert open_minutes("Su 18:00-01:30") == [(0, 90), (SU + 1080, WEEK)]


def test_a_later_rule_for_the_next_day_leaves_the_late_night_alone():
    # Not by the specification's letter, which would close Friday at midnight (decision F.35).
    assert open_minutes("Fr 16:00-01:00; Sa 12:00-01:00") == [
        (FR + 960, SA + 60),
        (SA + 720, SU + 60),
    ]
    assert open_minutes("Sa 16:00-02:00; Su off") == [(SA + 960, SU + 120)]


@pytest.mark.parametrize(
    "text",
    [
        "",
        "   ",
        '"temporarily closed"',
        '"60 prior to first flight till 9pm"',
        'closed "due to construction"',
        "11:00+",
        "Mo-Sa 17:00+; Su,PH off",
        "May-Nov: Su 11:00-17:00",
        "Mo-Fr 07:00-15:00; Sa-Su 08:00-16:00; Nov Th[4] off; Dec 25 off",
        'Mo-Su 08:00-11:00 "breakfast"; Mo-Su 11:30-23:00',
        'Mo-Su 17:00-22:00 "Dinner" || Sa,Su 10:00-15:00 "Brunch"',
        "Mo-Tu 16:00-23:00; We-Th 11:00-23:00; Fr-Sa 01:00+, Su 11:00-23:00",
        # Two halves of a day split by ";": by the letter the first is lost, plainly not meant.
        "11:00-15:00;16:00-22:00",
        "Mo-Su 17:00-22:00; Sa-Su 10:30-15:00",
        "Mo-Fr 07:30-14:30,17:00-22:00; Mo-We 22:00-24:00",
        # Nights that end past 4 in the morning: PM left out of the end, in every real one.
        "08:00-05:00",
        "Mo-Th 11:30-22:00; Fr 11:30-11:00",
        "Mo 20:00-28:15",
        # Closed on some days, or about holidays, and nothing on the others.
        "Su off",
        "PH off",
        "PH 10:00-14:00",
        # Made up: what an editor could write.
        "Mo-Fr",
        "Mo-Fr 9-17",
        "Mo-Fr 9am-5pm",
        "Mo-Xx 09:00-17:00",
        "SH 09:00-17:00",
        "Mo 09:00-09:00",
        "Mo 09:75-17:00",
        "Mo 25:00-26:00",
        "Mo 09:00-49:00",
        "Mo 01:00-26:00",
        "Mo 09:00-17:00; unknown",
        "Mo 09:00-17:00 and more",
        "Mo 09:00-17:00,, Tu 09:00-17:00",
        "sunrise-sunset",
        "Mo 09:00-17:00;" * 500,
    ],
)
def test_anything_it_does_not_understand_is_unknown(text):
    assert open_minutes(text) is None


def test_a_text_built_to_be_slow_is_read_at_once():
    assert open_minutes("Mo," * 5000) is None
    assert open_minutes("Mo " + "09:00-10:00," * 5000) is None
