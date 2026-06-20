package com.jnb.edox.observability;

import com.zaxxer.hikari.HikariDataSource;
import com.zaxxer.hikari.HikariPoolMXBean;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import javax.sql.DataSource;
import java.lang.management.ManagementFactory;
import java.lang.management.MemoryUsage;
import java.time.OffsetDateTime;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/java-backend")
public class ObservabilityController {

    private final MeterRegistry meterRegistry;
    private final ObjectProvider<DataSource> dataSourceProvider;
    private final long slowRequestThresholdMs;

    public ObservabilityController(
            MeterRegistry meterRegistry,
            ObjectProvider<DataSource> dataSourceProvider,
            @Value("${edox.observability.slow-request-threshold-ms:2000}") long slowRequestThresholdMs
    ) {
        this.meterRegistry = meterRegistry;
        this.dataSourceProvider = dataSourceProvider;
        this.slowRequestThresholdMs = slowRequestThresholdMs;
    }

    @GetMapping("/observability")
    public ResponseEntity<Map<String, Object>> observability() {
        return ResponseEntity.ok(Map.of(
                "status", "ok",
                "timestamp", OffsetDateTime.now().toString(),
                "uptime_seconds", ManagementFactory.getRuntimeMXBean().getUptime() / 1000,
                "slow_request_threshold_ms", slowRequestThresholdMs,
                "runtime", runtimeSummary(),
                "datasource", dataSourceSummary(),
                "request_metrics", requestMetrics()
        ));
    }

    private Map<String, Object> runtimeSummary() {
        MemoryUsage heap = ManagementFactory.getMemoryMXBean().getHeapMemoryUsage();
        MemoryUsage nonHeap = ManagementFactory.getMemoryMXBean().getNonHeapMemoryUsage();
        return Map.of(
                "processors", ManagementFactory.getOperatingSystemMXBean().getAvailableProcessors(),
                "heap_used_mb", bytesToMb(heap.getUsed()),
                "heap_committed_mb", bytesToMb(heap.getCommitted()),
                "heap_max_mb", bytesToMb(heap.getMax()),
                "non_heap_used_mb", bytesToMb(nonHeap.getUsed()),
                "non_heap_committed_mb", bytesToMb(nonHeap.getCommitted())
        );
    }

    private Map<String, Object> dataSourceSummary() {
        DataSource dataSource = dataSourceProvider.getIfAvailable();
        if (dataSource == null) {
            return Map.of("configured", false);
        }
        if (dataSource instanceof HikariDataSource hikariDataSource) {
            HikariPoolMXBean pool = hikariDataSource.getHikariPoolMXBean();
            Map<String, Object> payload = new LinkedHashMap<>();
            payload.put("configured", true);
            payload.put("pool_name", hikariDataSource.getPoolName());
            payload.put("maximum_pool_size", hikariDataSource.getMaximumPoolSize());
            payload.put("minimum_idle", hikariDataSource.getMinimumIdle());
            if (pool != null) {
                payload.put("active_connections", pool.getActiveConnections());
                payload.put("idle_connections", pool.getIdleConnections());
                payload.put("total_connections", pool.getTotalConnections());
                payload.put("threads_awaiting_connection", pool.getThreadsAwaitingConnection());
            }
            return payload;
        }
        return Map.of(
                "configured", true,
                "type", dataSource.getClass().getSimpleName()
        );
    }

    private List<Map<String, Object>> requestMetrics() {
        return meterRegistry.find(RequestMetricsFilter.REQUEST_TIMER_NAME)
                .timers()
                .stream()
                .sorted(Comparator
                        .comparing((Timer timer) -> tagValue(timer, "route_group"))
                        .thenComparing(timer -> tagValue(timer, "method"))
                        .thenComparing(timer -> tagValue(timer, "status")))
                .limit(50)
                .map(timer -> Map.<String, Object>of(
                        "method", tagValue(timer, "method"),
                        "route_group", tagValue(timer, "route_group"),
                        "status", tagValue(timer, "status"),
                        "count", timer.count(),
                        "total_ms", Math.round(timer.totalTime(java.util.concurrent.TimeUnit.MILLISECONDS)),
                        "max_ms", Math.round(timer.max(java.util.concurrent.TimeUnit.MILLISECONDS))
                ))
                .toList();
    }

    private String tagValue(Timer timer, String tag) {
        String value = timer.getId().getTag(tag);
        return value == null ? "" : value;
    }

    private long bytesToMb(long bytes) {
        return bytes / (1024 * 1024);
    }
}
