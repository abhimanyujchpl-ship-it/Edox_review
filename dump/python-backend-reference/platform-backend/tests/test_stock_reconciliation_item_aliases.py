from app.modules.connectors.services.stock_reconciliation import (
    ItemKeyResolver,
    _item_alias_key,
    _item_display_name,
    _normalize,
)


def test_item_alias_key_merges_punctuation_and_corrupt_separators() -> None:
    assert _item_alias_key("25.40 X 38.10 Rectangular Tube (Do't Use)") == _item_alias_key(
        "25.40 X 38.10 Rectangular Tube (Dot Use)"
    )
    assert _item_alias_key("Aluminium EXtrusion Cut Pcs\u00a02024") == _item_alias_key(
        "Aluminium EXtrusion Cut Pcs\ufffd2024"
    )


def test_item_resolver_uses_unique_master_alias_key() -> None:
    master_name = (
        "25.40 X 38.10 Rectangular Tube - 3660 - 175 - 6063 T6 (H) Alu (Do't Use)"
    )
    master_key = _normalize(master_name)
    resolver = ItemKeyResolver(
        exact_to_key={master_key: master_key},
        alias_to_key={_item_alias_key(master_name): master_key},
        display_by_key={master_key: master_name},
    )

    assert (
        resolver.key_for(
            "25.40 X 38.10 Rectangular Tube - 3660 - 175 - 6063 T6 (H) Alu (Dot Use)"
        )
        == master_key
    )
    assert resolver.display_name_for(master_key, None) == master_name


def test_item_display_name_repairs_cut_pcs_year_separator() -> None:
    assert _item_display_name("Aluminium EXtrusion Cut Pcs2024") == "Aluminium EXtrusion Cut Pcs 2024"
    assert _item_display_name("Aluminium EXtrusion Cut Pcs\ufffd2024") == "Aluminium EXtrusion Cut Pcs 2024"
