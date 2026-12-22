"""Static first filter for experiments. The sandbox in run.py is the real protection.

The checker walks the code in execution order and tracks what each name holds, as a tuple:
("module", dotted name), ("frame", columns the code added) for `future` and its copies,
("path",) for anything built from workdir, ("text", strings), ("function", node, scope).
"""
import ast
import json
import os
from pathlib import Path

RULES = json.loads((Path(__file__).resolve().parents[1] / "rules.json").read_text())
KNOWN = set(RULES["future_columns"])
COLUMNS = KNOWN | set(RULES["history_columns"])
MODULES = {"numpy", "pandas", "lightgbm", "sklearn", "torch", "math", "json", "pathlib", "dataclasses",
           "collections", "itertools", "functools", "warnings", "os"}
OS_ALLOWED = {"environ", "getenv", "replace"}
BANNED_NAMES = {"open", "exec", "eval", "compile", "globals"}
BANNED_ATTRIBUTES = {"os", "sys", "subprocess", "socket", "builtins", "system", "popen"}
READERS = {"load", "loadtxt", "genfromtxt", "fromfile", "memmap", "open_memmap"}
PATH_IO = {"open", "read_text", "read_bytes", "write_text", "write_bytes"}
FRAME_COPIES = {"copy", "reset_index", "sort_values", "sort_index", "drop", "drop_duplicates", "query", "astype",
                "fillna", "head", "assign"}
PASS_THROUGH = {"str", "list", "tuple", "set", "sorted", "reversed", "iter", "next", "min", "max"}
SIGNATURE = ["history", "future", "seed", "workdir"]
PATH = ("path",)


def write_json(path, value):
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(value, indent=2))
    os.replace(tmp, path)


def is_dunder(name):
    return name.startswith("__") and name.endswith("__")


def leaves_folder(node, absolute=True):
    return any(isinstance(n, ast.Constant) and isinstance(n.value, str)
               and (".." in n.value or absolute and n.value.startswith("/")) for n in ast.walk(node))


class Checker(ast.NodeVisitor):
    def __init__(self):
        self.env, self.found, self.used = {}, set(), {}
        self.pending, self.visited, self.called = [], set(), set()

    def report(self, rule, node, detail):
        self.found.add((rule, node.lineno, detail))

    # What an expression holds.
    def value(self, node):
        match node:
            case ast.Name():
                return self.env.get(node.id)
            case ast.Constant(value=str()):
                return "text", {node.value}
            case ast.NamedExpr() | ast.Starred():
                return self.value(node.value)
            case ast.List() | ast.Tuple() | ast.Set():
                items = [self.value(e) for e in node.elts]
                if items and all(i == PATH for i in items):
                    return PATH
                return "text", set().union(*(i[1] for i in items if i and i[0] == "text"))
            case ast.IfExp():
                a, b = self.value(node.body), self.value(node.orelse)
                return a if a == b else next((v for v in (a, b) if v and v[0] == "frame"), None)
            case ast.JoinedStr(values=[ast.FormattedValue() as first, *_]):
                return PATH if self.value(first.value) == PATH and not leaves_folder(node, False) else None
            case ast.BinOp(op=ast.Div()):
                return PATH if self.value(node.left) == PATH and not leaves_folder(node.right) else None
            case ast.BinOp(op=ast.Add()):
                a, b = self.value(node.left), self.value(node.right)
                if a == PATH:
                    return None if leaves_folder(node.right, False) else PATH
                lists = not isinstance(node.left, ast.Constant) and not isinstance(node.right, ast.Constant)
                if a and b and a[0] == b[0] == "text" and lists:
                    return "text", a[1] | b[1]
            case ast.Attribute():
                base = self.value(node.value)
                if base and base[0] == "module":
                    return "module", f"{base[1]}.{node.attr}"
                if base and base[0] == "frame" and node.attr in ("loc", "iloc"):
                    return base
            case ast.Subscript():
                base = self.value(node.value)
                if base == PATH:
                    return PATH
                if base and base[0] == "frame" and not isinstance(self.column_index(node), ast.Constant):
                    return "frame", set(base[1])
            case ast.Call():
                return self.call_value(node)

    def call_value(self, node):
        func, first = self.value(node.func), self.value(node.args[0]) if node.args else None
        if isinstance(node.func, ast.Attribute):
            base = self.value(node.func.value)
            if base == PATH and not any(leaves_folder(a) for a in node.args):
                return PATH
            if base and base[0] == "frame" and node.func.attr in FRAME_COPIES:
                added = {k.arg or "*" for k in node.keywords} if node.func.attr == "assign" else set()
                return "frame", base[1] | added | ({"index"} if node.func.attr == "reset_index" else set())
        if func in (("module", "pathlib.Path"), ("module", "pandas.DataFrame")) or (
                func is None and isinstance(node.func, ast.Name) and node.func.id in PASS_THROUGH):
            return None if first == PATH and any(leaves_folder(a) for a in node.args) else first

    def bind(self, target, value, source=None):
        if isinstance(target, ast.Name):
            self.env[target.id] = value
        elif isinstance(target, (ast.Tuple, ast.List)):
            paired = isinstance(source, (ast.Tuple, ast.List)) and len(source.elts) == len(target.elts)
            values = [self.value(e) for e in source.elts] if paired else [None] * len(target.elts)
            for t, v in zip(target.elts, values):
                self.bind(t, v)
        elif isinstance(target, ast.Starred):
            self.bind(target.value, None)

    # Columns of `future`.
    def read(self, node, frame, columns):
        for column in columns - frame[1]:
            if column in KNOWN:
                self.used.setdefault(column, node.lineno)
            elif column in COLUMNS or "*" not in frame[1]:
                self.report("leak", node, f"leak: column '{column}' is read from the forecast days "
                                          "but it is not known in advance")

    def column_index(self, node):
        if isinstance(node.value, ast.Attribute) and node.value.attr in ("loc", "iloc"):
            return node.slice.elts[1] if isinstance(node.slice, ast.Tuple) and len(node.slice.elts) == 2 else None
        return node.slice

    def visit_Subscript(self, node, augmented=False):
        base = self.value(node.value)
        if base and base[0] == "frame":
            index = self.column_index(node)
            columns = self.value(index)
            columns = columns[1] if columns and columns[0] == "text" else set()
            if isinstance(node.ctx, ast.Load) or augmented:
                self.read(node, base, columns)
            if isinstance(node.ctx, ast.Store) and index is not None:
                base[1].update(columns or {"*"})
        self.generic_visit(node)

    def visit_Attribute(self, node):
        base, name = self.value(node.value), node.attr
        if is_dunder(name) and name != "__init__":
            self.report("dunder", node, f"access to {name} is not allowed")
        if base == ("module", "os"):
            if name not in OS_ALLOWED:
                self.report("os", node, f"os.{name} is not allowed; os is only for environment variables and os.replace")
        elif name in BANNED_ATTRIBUTES:
            self.report("system", node, f"access to .{name} is not allowed")
        if base and base[0] == "frame":
            if isinstance(node.ctx, ast.Store):
                base[1].add("*" if name == "columns" else name)
            elif name in COLUMNS and id(node) not in self.called:
                self.read(node, base, {name})
        self.generic_visit(node)

    # Names, imports and calls.
    def visit_Name(self, node):
        if isinstance(node.ctx, ast.Load) and (
                node.id in BANNED_NAMES or is_dunder(node.id) and node.id != "__name__"
                or node.id == "getattr" and id(node) not in self.called):
            self.report("builtin", node, f"use of {node.id} is not allowed")

    def visit_Import(self, node):
        for alias in node.names:
            top = alias.name.split(".")[0]
            if top not in MODULES or top == "os" and alias.name != "os":
                self.report("import", node, f"import of {alias.name} is not allowed")
            self.env[alias.asname or top] = "module", alias.name if alias.asname else top

    def visit_ImportFrom(self, node):
        module = "." * node.level + (node.module or "")
        top = module.split(".")[0]
        for alias in node.names:
            if top not in MODULES or alias.name == "*" or alias.name in BANNED_ATTRIBUTES \
                    or top == "os" and (module != "os" or alias.name not in OS_ALLOWED):
                self.report("import", node, f"import of {alias.name} from {module} is not allowed")
            self.env[alias.asname or alias.name] = "module", f"{module}.{alias.name}"

    def visit_Call(self, node):
        self.called.add(id(node.func))
        func = self.value(node.func)
        if isinstance(node.func, ast.Name) and node.func.id == "getattr":
            if len(node.args) > 1 and isinstance(node.args[1], ast.Constant) and isinstance(node.args[1].value, str):
                self.visit(ast.copy_location(ast.Attribute(node.args[0], node.args[1].value, ast.Load()), node))
            else:
                self.report("builtin", node, "getattr needs a literal attribute name")
        if func and func[0] == "module":
            top, last = func[1].split(".")[0], func[1].split(".")[-1]
            if top in ("pandas", "numpy", "torch") and (last in READERS or last.startswith("read_")) \
                    or top == "pathlib" and last in PATH_IO:
                if PATH not in [self.value(a) for a in node.args[:1] or [k.value for k in node.keywords]]:
                    self.report("file", node, f"{func[1]} uses a path that is not built from workdir")
        elif isinstance(node.func, ast.Attribute):
            base, name = self.value(node.func.value), node.func.attr
            if name in PATH_IO and base != PATH:
                self.report("file", node, f".{name}() on a path that is not built from workdir")
            if base and base[0] == "frame" and node.args:
                column = self.value(node.args[1 if name == "insert" and len(node.args) > 1 else 0])
                if name in ("get", "pop") and column and column[0] == "text":
                    self.read(node, base, column[1])
                elif name == "insert":
                    base[1].update(column[1] if column and column[0] == "text" else {"*"})
        self.generic_visit(node)
        if func and func[0] == "function":
            self.enter(func[1], func[2], node)

    # Statements that bind names.
    def visit_Assign(self, node):
        self.visit(node.value)
        value = self.value(node.value)
        for target in node.targets:
            self.visit(target)
            self.bind(target, value, node.value)

    def visit_AnnAssign(self, node):
        if node.value:
            self.visit_Assign(ast.Assign([node.target], node.value))
        self.visit(node.annotation)

    def visit_NamedExpr(self, node):
        self.visit_Assign(ast.Assign([node.target], node.value))

    def visit_AugAssign(self, node):
        self.visit(node.value)
        if isinstance(node.target, ast.Subscript):
            self.visit_Subscript(node.target, augmented=True)
        else:
            self.visit(node.target)
            self.bind(node.target, self.value(ast.BinOp(node.target, node.op, node.value)))

    def loop(self, target, iterable):
        self.visit(iterable)
        value = self.value(iterable)
        self.visit(target)
        self.bind(target, value if value and value[0] in ("path", "text") else None)

    def visit_For(self, node):
        self.loop(node.target, node.iter)
        for child in node.body + node.orelse:
            self.visit(child)

    def visit_With(self, node):
        for item in node.items:
            self.visit(item.context_expr)
            if item.optional_vars:
                self.bind(item.optional_vars, self.value(item.context_expr))
        for child in node.body:
            self.visit(child)

    def visit_ListComp(self, node):
        outer, self.env = self.env, dict(self.env)
        for g in node.generators:
            self.loop(g.target, g.iter)
            for test in g.ifs:
                self.visit(test)
        for part in (node.key, node.value) if isinstance(node, ast.DictComp) else (node.elt,):
            self.visit(part)
        self.env = outer

    visit_SetComp = visit_GeneratorExp = visit_DictComp = visit_ListComp

    # Functions are walked when called, with what the caller passes; uncalled ones at the end.
    def visit_FunctionDef(self, node, method=False):
        for part in [*node.decorator_list, node.args, *([node.returns] if node.returns else [])]:
            self.visit(part)
        if not method:
            self.env[node.name] = "function", node, self.env
        self.pending.append((node, self.env))

    visit_AsyncFunctionDef = visit_FunctionDef

    def visit_ClassDef(self, node):
        for part in [*node.decorator_list, *node.bases, *node.keywords]:
            self.visit(part)
        self.env[node.name] = None
        outer, self.env = self.env, dict(self.env)
        for child in node.body:
            if isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef)):
                self.visit_FunctionDef(child, method=True)
            else:
                self.visit(child)
        self.env = outer

    def visit_Lambda(self, node):
        self.visit(node.args)
        outer, self.env = self.env, dict(self.env)
        for a in ast.walk(node.args):
            if isinstance(a, ast.arg):
                self.env[a.arg] = None
        self.visit(node.body)
        self.env = outer

    def enter(self, node, scope, call=None):
        a = node.args
        positional = [p.arg for p in a.posonlyargs + a.args]
        values = dict.fromkeys(positional + [p.arg for p in [*a.kwonlyargs, a.vararg, a.kwarg] if p])
        if call is None or any(isinstance(v, ast.Starred) for v in call.args) or any(k.arg is None for k in call.keywords):
            values |= {n: v for n, v in (("future", ("frame", set())), ("workdir", PATH)) if n in values}
        else:
            values |= {n: self.value(v) for n, v in zip(positional, call.args)}
            values |= {k.arg: self.value(k.value) for k in call.keywords}
        key = id(node), str([(n, v[0], sorted(v[1]) if v[0] in ("frame", "text") else v[1:2])
                             for n, v in values.items() if v])
        if key in self.visited:
            return
        self.visited |= {key, id(node)}
        outer, self.env = self.env, scope | values
        for child in node.body:
            self.visit(child)
        self.env = outer

    def module(self, tree):
        for child in tree.body:
            self.visit(child)
        self.pending.sort(key=lambda p: p[0].name != "fit_predict")
        for node, scope in self.pending:  # grows while nested functions are found
            if id(node) not in self.visited:
                self.enter(node, scope)


def check_code(tree, inputs):
    checker = Checker()
    public = [n for n in tree.body if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)) and n.name[0] != "_"]
    if [n.name for n in public] != ["fit_predict"]:
        checker.found.add(("public-function", public[-1].lineno if public else 1,
                           "exactly one public function, fit_predict, is required; start helper names with _"))
    for node in public:
        a = node.args
        plain = not (a.posonlyargs or a.kwonlyargs or a.vararg or a.kwarg or a.defaults)
        if node.name == "fit_predict" and (
                isinstance(node, ast.AsyncFunctionDef) or not plain or [p.arg for p in a.args] != SIGNATURE):
            checker.report("signature", node, "must be def fit_predict(history, future, seed, workdir)")
    checker.module(tree)
    for column, line in checker.used.items():
        if column not in inputs:
            checker.found.add(("card-mismatch", line,
                               f"the code reads '{column}' from the forecast days but card.json does not list it"))
    return checker.found


def check(experiment):
    found, inputs = set(), []
    try:
        card = json.loads((experiment / "card.json").read_text())
        inputs = card["future_inputs"]
        if card["scope"] not in RULES["scopes"] or not isinstance(inputs, list) \
                or not all(isinstance(c, str) for c in inputs):
            raise ValueError("scope or future_inputs is not valid")
    except (OSError, ValueError, KeyError, TypeError) as error:
        found.add(("card", 0, f"card.json: {type(error).__name__}: {error}"))
        inputs = []
    for column in set(inputs) - KNOWN:
        found.add(("leak", 0, f"leak: card.json lists column '{column}' in future_inputs "
                              "but it is not known in advance"))
    try:
        found |= check_code(ast.parse((experiment / "experiment.py").read_bytes()), inputs)
    except (OSError, SyntaxError) as error:
        found.add(("syntax", getattr(error, "lineno", None) or 0, f"experiment.py: {error}"))
    problems = [{"rule": r, "line": n, "detail": d} for r, n, d in sorted(found, key=lambda p: (p[1], p[0], p[2]))]
    write_json(experiment / "check.json", {"ok": not problems, "problems": problems})
    return problems
