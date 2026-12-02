import urllib.request
import urllib.error
import json
import random
import string
import time
import sys

import sys
import os

# Ensure UTF-8 output on Windows
sys.stdout.reconfigure(encoding='utf-8')

BASE_URL = "http://127.0.0.1:9000/api/v1"

def log_test(name, passed, detail=""):
    status = "✅ PASS" if passed else "❌ FAIL"
    print(f"[{status}] {name} {('- ' + detail) if detail else ''}")

def api_request(method, endpoint, data=None, token=None):
    url = f"{BASE_URL}{endpoint}"
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    
    body = json.dumps(data).encode("utf-8") if data is not None else None
    req = urllib.request.Request(url, data=body, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=4) as response:
            resp_body = response.read().decode("utf-8")
            try:
                return response.status, json.loads(resp_body)
            except Exception:
                return response.status, resp_body
    except urllib.error.HTTPError as e:
        err_body = e.read().decode("utf-8")
        try:
            return e.code, json.loads(err_body)
        except Exception:
            return e.code, err_body
    except Exception as ex:
        return 599, str(ex)

def run_monkey_tests():
    print("=" * 70)
    print("🐵 STARTING MONKEY & CHAOS STRESS TESTS FOR PMS AI BACKEND 🐵")
    print("=" * 70)
    
    results = {"total": 0, "passed": 0, "failed": 0}

    def check(name, condition, detail=""):
        results["total"] += 1
        if condition:
            results["passed"] += 1
            log_test(name, True, detail)
        else:
            results["failed"] += 1
            log_test(name, False, detail)

    # 1. Root and Health Checks
    try:
        req = urllib.request.Request("http://127.0.0.1:9000/")
        with urllib.request.urlopen(req, timeout=3) as resp:
            check("Root Health Endpoint (GET /)", resp.status == 200, f"Status: {resp.status}")
    except Exception as e:
        check("Root Health Endpoint (GET /)", False, str(e))

    # 2. Authentication Fuzzing
    # 2.1 Valid Login
    status, body = api_request("POST", "/auth/login", {"username": "admin", "password": "admin123"})
    token = body.get("access_token") if isinstance(body, dict) else None
    check("Admin Login Valid", status == 200 and token is not None, f"Token obtained: {bool(token)}")

    # 2.2 Wrong Password
    status, body = api_request("POST", "/auth/login", {"username": "admin", "password": "wrong_password_999"})
    check("Login Wrong Password Rejected", status == 401, f"Status: {status}")

    # 2.3 SQL Injection in Login
    status, body = api_request("POST", "/auth/login", {"username": "' OR '1'='1", "password": "' OR '1'='1"})
    check("Login SQL Injection Defended", status in [400, 401, 422], f"Status: {status}")

    # 2.4 Huge Payload in Login
    huge_str = "A" * 10000
    status, body = api_request("POST", "/auth/login", {"username": huge_str, "password": huge_str})
    check("Login Huge String Handled (No 500)", status in [400, 401, 422], f"Status: {status}")

    # 3. Companies Endpoint Fuzzing
    status, body = api_request("GET", "/companies", token=token)
    check("GET /companies Valid", status == 200 and isinstance(body, list), f"Found {len(body) if isinstance(body, list) else 0} companies")

    # 4. Sites Endpoint Chaos
    # 4.1 Valid Sites
    status, body = api_request("GET", "/sites", token=token)
    check("GET /sites Valid", status == 200 and isinstance(body, list), f"Found {len(body) if isinstance(body, list) else 0} sites")

    # 4.2 Non-existent Site ID
    status, body = api_request("GET", "/sites/9999999", token=token)
    check("GET /sites/9999999 Not Found Handled", status in [404, 405, 422], f"Status: {status}")

    # 4.3 Negative Site ID
    status, body = api_request("GET", "/sites/-50", token=token)
    check("GET /sites/-50 Handled", status in [404, 405, 422], f"Status: {status}")

    # 5. Cameras Endpoint Fuzzing
    status, body = api_request("GET", "/cameras", token=token)
    check("GET /cameras Valid", status == 200 and isinstance(body, list), f"Found {len(body) if isinstance(body, list) else 0} cameras")

    # 5.1 Cameras with garbage site_id query param
    status, body = api_request("GET", "/cameras?site_id=not_a_number", token=token)
    check("GET /cameras with invalid site_id param (422)", status == 422, f"Status: {status}")

    # 5.2 Cameras with negative site_id
    status, body = api_request("GET", "/cameras?site_id=-999", token=token)
    check("GET /cameras?site_id=-999 Returns Empty (No 500)", status == 200 and isinstance(body, list) and len(body) == 0, f"Status: {status}")

    # 5.3 Register Camera with Duplicate Code
    status, body = api_request("POST", "/cameras", {
        "code": "CAM-KHI-ENT01", # Already exists
        "name": "Duplicate Code Test",
        "site_id": 30
    }, token=token)
    check("Register Camera Duplicate Code Rejected (400)", status == 400, f"Status: {status}")

    # 5.4 Register Camera with Non-Existent Site
    status, body = api_request("POST", "/cameras", {
        "code": f"CAM-RANDOM-{random.randint(10000, 99999)}",
        "name": "Invalid Site Test",
        "site_id": 999999
    }, token=token)
    check("Register Camera Non-Existent Site Rejected (404)", status == 404, f"Status: {status}")

    # 5.5 Register Camera with Missing Required Fields
    status, body = api_request("POST", "/cameras", {"location": "Only location provided"}, token=token)
    check("Register Camera Missing Fields Validation (422)", status == 422, f"Status: {status}")

    # 6. Ticket Management Fuzzing
    # 6.1 Valid List Tickets
    status, body = api_request("GET", "/tickets?limit=10", token=token)
    check("GET /tickets Valid", status == 200 and isinstance(body, list), f"Found {len(body) if isinstance(body, list) else 0} tickets")

    # 6.2 Filter Tickets by search with special chars
    status, body = api_request("GET", "/tickets?search=%27%20OR%201=1--", token=token)
    check("GET /tickets SQL Injection Search Handled (No 500)", status == 200 and isinstance(body, list), f"Status: {status}")

    # 6.3 Negative Limit
    status, body = api_request("GET", "/tickets?limit=-1", token=token)
    check("GET /tickets Negative Limit Handled", status in [200, 400, 422], f"Status: {status}")

    # 6.4 Preview Ticket Number
    status, body = api_request("GET", "/tickets/preview-number?site_id=30&company_id=7&increment=149782", token=token)
    expected_num = "AI7S30Y26149782"
    actual_num = body.get("preview_ticket_number") if isinstance(body, dict) else ""
    check("Ticket Preview Number Generation", status == 200 and actual_num == expected_num, f"Generated: {actual_num}")

    # 6.5 Preview Ticket with Chaos Parameters
    status, body = api_request("GET", "/tickets/preview-number?site_id=999&company_id=888&increment=99999999", token=token)
    check("Ticket Preview with Large Params", status == 200, f"Status: {status}")

    # 7. AI Monitoring Summary Fuzzing
    status, body = api_request("GET", "/monitoring/summary", token=token)
    check("GET /monitoring/summary Valid", status == 200 and isinstance(body, dict), f"Status: {status}")

    status, body = api_request("GET", "/monitoring/summary?site_id=999999", token=token)
    check("GET /monitoring/summary with Unknown Site Handled", status == 200, f"Status: {status}")

    # 8. Events Endpoint Fuzzing
    status, body = api_request("GET", "/events?limit=5", token=token)
    check("GET /events Valid", status == 200 and isinstance(body, list), f"Found {len(body) if isinstance(body, list) else 0} events")

    # 9. Alerts Endpoint Fuzzing
    status, body = api_request("GET", "/alerts", token=token)
    check("GET /alerts Valid", status == 200 and isinstance(body, list), f"Found {len(body) if isinstance(body, list) else 0} alerts")

    # 10. Audit Logs Endpoint Fuzzing
    status, body = api_request("GET", "/audit-logs?limit=10", token=token)
    check("GET /audit-logs Valid", status == 200 and isinstance(body, list), f"Found {len(body) if isinstance(body, list) else 0} audit logs")

    # 11. Rapid Concurrency / Burst Simulation (10 fast requests)
    burst_success = True
    start_time = time.time()
    for i in range(10):
        st, _ = api_request("GET", "/monitoring/summary", token=token)
        if st != 200:
            burst_success = False
            break
    elapsed = time.time() - start_time
    check(f"Burst 10 Rapid Monitoring Calls in {elapsed:.2f}s", burst_success, f"Time: {elapsed:.2f}s")

    print("=" * 70)
    print(f"📊 SUMMARY: {results['passed']}/{results['total']} TESTS PASSED ({results['failed']} failed)")
    print("=" * 70)

    if results["failed"] > 0:
        sys.exit(1)

if __name__ == "__main__":
    run_monkey_tests()
