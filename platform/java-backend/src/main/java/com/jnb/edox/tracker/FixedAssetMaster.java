package com.jnb.edox.tracker;

public enum FixedAssetMaster {
    USEFUL_LIFE("fixed_asset_useful_life_master", "Useful life added successfully", "Useful life not found"),
    GROUPS("fixed_asset_group_master", "Group added successfully", "Class of assets not found"),
    ITEMS("fixed_asset_schedule_master", "Item added successfully", "Group of assets not found"),
    VENDORS("fixed_asset_vendor_master", "Vendor added successfully", "Vendor not found"),
    LOCATIONS("fixed_asset_location_master", "Location added successfully", "Location not found"),
    COST_CENTRES("fixed_asset_cost_centre_master", "Cost centre added successfully", "Cost centre not found");

    private final String table;
    private final String createdMessage;
    private final String notFoundMessage;

    FixedAssetMaster(String table, String createdMessage, String notFoundMessage) {
        this.table = table;
        this.createdMessage = createdMessage;
        this.notFoundMessage = notFoundMessage;
    }

    public String table() {
        return table;
    }

    public String createdMessage() {
        return createdMessage;
    }

    public String notFoundMessage() {
        return notFoundMessage;
    }
}
