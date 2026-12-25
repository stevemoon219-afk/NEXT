"""
A calculator for numbers a model writes. Expressions are parsed with ast and walked by hand:
only the names and functions listed here exist, and nothing is ever passed to eval().
"""
import ast
import math
import operator

MAX_LEN, MAX_POWER, MAX_BITS = 400, 100, 4096
CONSTANTS = {"pi": math.pi, "e": math.e, "tau": math.tau}
_PLAIN = ("sqrt", "cbrt", "exp", "log", "log2", "log10", "sin", "cos", "tan", "asin", "acos", "atan", "atan2",
          "sinh", "cosh", "tanh", "hypot", "floor", "ceil", "fabs", "degrees", "radians", "gcd", "lcm", "erf")
FUNCTIONS = {**{n: getattr(math, n) for n in _PLAIN}, "abs": abs}
# These grow without limit, so their inputs are capped.
CAPPED = {"factorial": (math.factorial, 170), "comb": (math.comb, 1000), "perm": (math.perm, 170), "gamma": (math.gamma, 170)}
OPS = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul, ast.Div: operator.truediv}


class CalcError(ValueError):
    pass


def parse(expression: str) -> ast.expr:
    text = str(expression).strip()
    if not text or len(text) > MAX_LEN:
        raise CalcError(f"The expression must have 1 to {MAX_LEN} characters.")
    try:
        return ast.parse(text, mode="eval").body
    except (SyntaxError, ValueError, RecursionError, MemoryError):
        raise CalcError(f"Can't read “{text[:80]}”. Write it like 3*x**2 + sin(pi/4).") from None


def _power(a, b):
    if abs(b) > MAX_POWER:
        raise CalcError(f"The exponent may be at most {MAX_POWER}.")
    if isinstance(a, int) and isinstance(b, int) and a.bit_length() * max(b, 1) > MAX_BITS:
        a = float(a)
    out = a ** b
    if isinstance(out, complex):
        raise CalcError("That power has no real value.")
    return out


def value(node: ast.expr, x=None):
    if isinstance(node, ast.Constant) and type(node.value) in (int, float):
        return node.value
    if isinstance(node, ast.Name):
        if node.id in CONSTANTS:
            return CONSTANTS[node.id]
        if node.id == "x" and x is not None:
            return x
        raise CalcError(f"“{node.id}” isn't known. Put numbers in place of letters.")
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.USub, ast.UAdd)):
        v = value(node.operand, x)
        return -v if isinstance(node.op, ast.USub) else v
    if isinstance(node, ast.BinOp):
        a, b = value(node.left, x), value(node.right, x)
        if isinstance(node.op, ast.Pow):
            return _power(a, b)
        if (op := OPS.get(type(node.op))):
            out = op(a, b)
            return float(out) if isinstance(out, int) and out.bit_length() > MAX_BITS else out
    if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and not node.keywords and len(node.args) <= 8:
        args = [value(a, x) for a in node.args]
        if node.func.id in FUNCTIONS:
            return FUNCTIONS[node.func.id](*args)
        if node.func.id in CAPPED:
            fn, most = CAPPED[node.func.id]
            if any(abs(a) > most for a in args):
                raise CalcError(f"{node.func.id} takes numbers up to {most} here.")
            return fn(*args)
    raise CalcError("Only numbers, + - * / **, brackets and functions such as sqrt or sin work here.")


def evaluate(expression: str, x=None):
    node = parse(expression)
    try:
        out = value(node, x)
        if isinstance(out, float) and not math.isfinite(out):
            raise CalcError("The result isn't a finite number.")
        return out
    except CalcError:
        raise
    except (ArithmeticError, TypeError, ValueError, RecursionError) as e:
        raise CalcError(str(e) or type(e).__name__) from None


def show(v) -> str:
    return str(v) if isinstance(v, int) else f"{v:.12g}"


def _numbers(v, n: int) -> list[float]:
    if not isinstance(v, (list, tuple)) or len(v) != n or any(type(a) not in (int, float) or not math.isfinite(a) for a in v):
        raise CalcError(f"Expected {n} numbers.")
    return [float(a) for a in v]


def plot(spec: dict, points: int = 240) -> dict:
    """{"fn", "x": [from, to], "mark": [[x, y]]} -> the same with lines ready to draw."""
    if not isinstance(spec, dict):
        raise CalcError("A plot needs fn and x.")
    lo, hi = _numbers(spec.get("x"), 2)
    if not lo < hi:
        raise CalcError("The x range must go from low to high.")
    marks = [_numbers(m, 2) for m in (spec.get("mark") or [])[:8]]
    node = parse(spec.get("fn", ""))
    names = {n.id for n in ast.walk(node) if isinstance(n, ast.Name)}
    if (unknown := names - {"x", *CONSTANTS, *FUNCTIONS, *CAPPED}):
        raise CalcError(f"“{sorted(unknown)[0]}” isn't known in the plot. Only x may vary.")
    ys, why = [], None
    for i in range(points + 1):
        x = lo + (hi - lo) * i / points
        try:
            y = value(node, x)
            ys.append((x, float(y) if math.isfinite(y) else None))
        except CalcError as e:
            why = e
            ys.append((x, None))
        except (ArithmeticError, TypeError, ValueError, RecursionError):
            ys.append((x, None))                    # outside the function's domain
    good = sorted(y for _, y in ys if y is not None)
    if len(good) < 2:
        raise why or CalcError("The function has no values in that range.")
    # Near an asymptote a few huge values would flatten everything else.
    a, b = good[len(good) // 20], good[-1 - len(good) // 20]
    room = max(b - a, 1e-9)
    bottom = good[0] if good[0] > a - 3 * room else a - room
    top = good[-1] if good[-1] < b + 3 * room else b + room
    for m in marks:
        bottom, top = min(bottom, m[1]), max(top, m[1])
    if top - bottom < 1e-9:
        bottom, top = bottom - 1, top + 1
    lines, line, before = [], [], None
    for x, y in ys:
        jump = before is not None and y is not None and abs(y - before) > 1.5 * (top - bottom)
        if y is None or jump or not bottom - room <= y <= top + room:
            if len(line) > 1:
                lines.append(line)
            line = []
        if y is not None and bottom - room <= y <= top + room:
            line.append([round(x, 6), round(y, 6)])
        before = y
    if len(line) > 1:
        lines.append(line)
    pad = 0.06 * (top - bottom)
    return {"fn": str(spec["fn"]).strip(), "x": [lo, hi], "y": [bottom - pad, top + pad], "lines": lines, "mark": marks}
