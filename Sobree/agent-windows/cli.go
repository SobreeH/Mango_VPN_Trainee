package main

import (
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"net/http"
	"os"
	"runtime"
	"strings"
	"time"
)

var devOrigins = []string{"http://localhost:3000", "http://127.0.0.1:3000", "http://localhost:3001", "http://127.0.0.1:3001", "http://localhost:3002", "http://127.0.0.1:3002"}

func configForRun(path string) (PersistedConfig, bool, error) {
	cfg, exists, err := LoadPersistedConfig(path)
	if err != nil {
		return cfg, exists, err
	}
	cfg = applyConfigEnv(cfg)
	if cfg.DeviceFingerprint == "" {
		cfg.DeviceFingerprint = defaultDeviceFingerprint(cfg.Hostname, cfg.Platform)
		if exists {
			_ = SavePersistedConfig(path, cfg)
		}
	}
	if cfg.ListenAddr == "" {
		cfg.ListenAddr = defaultListenAddr
	}
	if cfg.APIURL == "" {
		cfg.APIURL = defaultApiBaseURL
	}
	if !exists && os.Getenv("AGENT_ALLOWED_ORIGINS") == "" && os.Getenv("MANGO_AGENT_ALLOWED_ORIGINS") == "" {
		cfg.AllowedOrigins = append([]string(nil), devOrigins...)
	}
	if cfg.PairingToken == "" {
		cfg.PairingToken = generatePairingToken()
		if exists {
			_ = SavePersistedConfig(path, cfg)
		} else {
			fmt.Fprintln(os.Stderr, "Generated ephemeral AGENT_PAIRING_TOKEN for local session")
		}
	}
	return cfg, exists, nil
}

func configPathArg(args []string) string {
	for i, a := range args {
		if a == "--config" && i+1 < len(args) {
			return args[i+1]
		}
		if strings.HasPrefix(a, "--config=") {
			return strings.TrimPrefix(a, "--config=")
		}
	}
	return DefaultConfigPath()
}

func runCommand(args []string) error {
	path := configPathArg(args)
	cfg, _, err := configForRun(path)
	if err != nil {
		return err
	}
	fs := flag.NewFlagSet("run", flag.ContinueOnError)
	config := fs.String("config", path, "config path")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if *config != path {
		cfg, _, err = configForRun(*config)
		if err != nil {
			return err
		}
	}
	client, err := BuildHTTPClient(cfg.CACertPath)
	if err != nil {
		return err
	}
	agent := NewAgent(AgentConfig{AllowedOrigins: cfg.AllowedOrigins, PairingToken: cfg.PairingToken, Version: defaultVersion, ApiBaseURL: cfg.APIURL, Hostname: cfg.Hostname, DeviceFingerprint: cfg.DeviceFingerprint, Platform: cfg.Platform, HTTPClient: client, ConfigPath: *config, CACertPath: cfg.CACertPath, ConfigLocked: cfg.Locked, ListenAddr: cfg.ListenAddr})
	return runAgent(cfg.ListenAddr, agent)
}

func configureCommand(args []string) error {
	fs := flag.NewFlagSet("configure", flag.ContinueOnError)
	path := fs.String("config", DefaultConfigPath(), "config path")
	api := fs.String("api", "", "API URL")
	origins := multiString{}
	fs.Var(&origins, "origin", "allowed origin")
	ca := fs.String("ca-cert", "", "CA certificate")
	lock := fs.String("lock", "", "lock config")
	rotate := fs.Bool("rotate-token", false, "rotate token")
	if err := fs.Parse(args); err != nil {
		return err
	}
	cfg, _, err := LoadPersistedConfig(*path)
	if err != nil {
		return err
	}
	if *api != "" {
		cfg.APIURL = *api
	}
	if len(origins) > 0 {
		cfg.AllowedOrigins = []string(origins)
	}
	if *ca != "" {
		cfg.CACertPath = *ca
	}
	if *lock != "" {
		cfg.Locked = strings.EqualFold(*lock, "true") || *lock == "1"
	}
	if cfg.PairingToken == "" || *rotate {
		cfg.PairingToken = generatePairingToken()
	}
	return SavePersistedConfig(*path, cfg)
}

func prepareInstallConfig(args []string) (string, error) {
	fs := flag.NewFlagSet("install", flag.ContinueOnError)
	path := fs.String("config", DefaultConfigPath(), "config path")
	api := fs.String("api", "", "API URL")
	origins := multiString{}
	fs.Var(&origins, "origin", "allowed origin")
	ca := fs.String("ca-cert", "", "CA certificate")
	locked := fs.Bool("lock", false, "lock config")
	if err := fs.Parse(args); err != nil {
		return "", err
	}
	cfg, _, err := LoadPersistedConfig(*path)
	if err != nil {
		return "", err
	}
	if *api != "" {
		cfg.APIURL = *api
	}
	if len(origins) > 0 {
		cfg.AllowedOrigins = []string(origins)
	}
	if *ca != "" {
		cfg.CACertPath = *ca
	}
	if *locked {
		cfg.Locked = true
	}
	if cfg.PairingToken == "" {
		cfg.PairingToken = generatePairingToken()
	}
	if cfg.DeviceFingerprint == "" {
		cfg.DeviceFingerprint = defaultDeviceFingerprint(cfg.Hostname, cfg.Platform)
	}
	return *path, SavePersistedConfig(*path, cfg)
}

type multiString []string

func (m *multiString) String() string     { return strings.Join(*m, ",") }
func (m *multiString) Set(v string) error { *m = append(*m, v); return nil }

func showTokenCommand(args []string) error {
	cfg, exists, err := LoadPersistedConfig(configPathArg(args))
	if err != nil {
		return err
	}
	if !exists {
		return errors.New("config file does not exist")
	}
	fmt.Println(cfg.PairingToken)
	return nil
}
func resetCommand(args []string) error {
	path := configPathArg(args)
	cfg, _, err := LoadPersistedConfig(path)
	if err != nil {
		return err
	}
	cfg.AllowedOrigins = []string{}
	cfg.APIURL = ""
	cfg.Locked = false
	cfg.PairingToken = generatePairingToken()
	return SavePersistedConfig(path, cfg)
}

func statusCommand(args []string) error {
	path := configPathArg(args)
	cfg, _, err := LoadPersistedConfig(path)
	if err != nil {
		return err
	}
	listenAddr := strings.TrimSpace(cfg.ListenAddr)
	if listenAddr == "" {
		listenAddr = defaultListenAddr
	}
	client := &http.Client{Timeout: 3 * time.Second}
	resp, probeErr := client.Get("http://" + listenAddr + "/health")
	if probeErr == nil {
		defer resp.Body.Close()
	}
	fmt.Printf("config path: %s\nconfigured origins: %d\nlocked: %t\n", path, len(cfg.AllowedOrigins), cfg.Locked)
	if probeErr != nil {
		return probeErr
	}
	var body map[string]any
	_ = json.NewDecoder(resp.Body).Decode(&body)
	return nil
}

func runCLI(args []string) error {
	cmd := "run"
	if len(args) > 0 && !strings.HasPrefix(args[0], "-") {
		cmd = args[0]
		args = args[1:]
	}
	switch cmd {
	case "run":
		return runCommand(args)
	case "version":
		fmt.Printf("%s %s\n", defaultVersion, defaultPlatform(runtime.GOOS, runtime.GOARCH))
		return nil
	case "status":
		return statusCommand(args)
	case "configure":
		return configureCommand(args)
	case "show-token":
		return showTokenCommand(args)
	case "reset":
		return resetCommand(args)
	case "install":
		return installCommand(args)
	case "uninstall":
		return uninstallCommand(args)
	default:
		return fmt.Errorf("unknown subcommand %q", cmd)
	}
}
