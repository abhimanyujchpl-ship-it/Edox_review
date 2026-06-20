package com.jnb.edox.compliancegst;

import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;

import java.nio.file.Files;
import java.nio.file.Path;

import static org.assertj.core.api.Assertions.assertThat;

class ComplianceGstRouteOwnershipTest {

    @Test
    void complianceGstFlywayMigrationIsOwnedByJavaPath() {
        assertThat(new ClassPathResource("db/migration/V6__compliance_gst_tables.sql").exists()).isTrue();
    }

    @Test
    void go17ComplianceGstRoutesAreOwnedByJavaControllerAndService() throws Exception {
        String controller = Files.readString(Path.of("src/main/java/com/jnb/edox/compliancegst/ComplianceGstController.java"));
        String service = Files.readString(Path.of("src/main/java/com/jnb/edox/compliancegst/ComplianceGstService.java"));

        assertThat(controller)
                .contains("/api/compliance/gst")
                .contains("multipart/form-data")
                .doesNotContain("sidecar");
        assertThat(service)
                .contains("portal-import")
                .contains("books-import")
                .contains("gstr1")
                .contains("gstr2b")
                .contains("gstr3b")
                .contains("einvoice")
                .contains("books_sales")
                .contains("books_purchases")
                .doesNotContain("http://127.0.0.1")
                .doesNotContain("localhost:");
    }

    @Test
    void go18ComplianceGstRouteGroupsAreOwnedByJavaService() throws Exception {
        String service = Files.readString(Path.of("src/main/java/com/jnb/edox/compliancegst/ComplianceGstService.java"));

        assertThat(service)
                .contains("reconciliation-v2")
                .contains("reports")
                .contains("ims")
                .contains("tagging")
                .contains("ledgers")
                .contains("month-close")
                .contains("workstation_browser_automation")
                .doesNotContain("http://127.0.0.1")
                .doesNotContain("localhost:");
    }
}
