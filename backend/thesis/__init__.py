"""The thesis engine: NEXT forms a claim, looks for evidence on both sides, attacks it and writes down what is left.
docs/overlay-spec.md section 8.

  store.py    ~/.next/theses/theses.db, the only place a stage reads from and writes to
  sources.py  OpenAlex, Crossref, arXiv and the pages themselves
  stages.py   what each stage asks the model for, and what code checks about the answer
  run.py      one run at a time: the order of stages, the limits, pause and resume, the routes
  report.py   the finished files
"""
