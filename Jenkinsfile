pipeline {
  agent any
  environment {
    TAG = "${env.GIT_COMMIT.take(7)}"
    REGISTRY = "ghcr.io/hassan-zahid110"
  }
  triggers {
    pollSCM('H/2 * * * *')
    cron('0 2 * * *')
  }
  stages {
    stage('Checkout & Test') {
      steps {
        sh 'if [ -f package-lock.json ]; then npm ci; else npm install --legacy-peer-deps; fi'
        sh 'npm run lint && npm test && npm run build'
      }
    }
    stage('Build & Tag Module Images by Commit SHA') {
      steps {
        sh "docker build -f docker/Dockerfile.gateway-ui -t ${REGISTRY}/idea-validator-gateway:${TAG} ."
        sh "docker build -f docker/Dockerfile.orchestrator -t ${REGISTRY}/idea-validator-orchestrator:${TAG} ."
        sh "docker build -f docker/Dockerfile.tool-layer-m5 -t ${REGISTRY}/idea-validator-m5:${TAG} ."
        sh "docker build -f docker/Dockerfile.kb-rag-m6 -t ${REGISTRY}/idea-validator-kb:${TAG} ."
        sh "docker build -f docker/Dockerfile.verdict-m11 -t ${REGISTRY}/idea-validator-verdict:${TAG} ."
        sh "docker build -f docker/Dockerfile.scorer-m10 -t ${REGISTRY}/idea-validator-scorer:${TAG} ."
        sh "docker build -f docker/Dockerfile.scouts-m4 -t ${REGISTRY}/idea-validator-scouts:${TAG} ."
      }
    }
    stage('Push to Registry') {
      steps {
        sh """
          for img in gateway orchestrator m5 kb verdict scorer scouts; do
            docker push ${REGISTRY}/idea-validator-\${img}:${TAG}
          done
        """
      }
    }
    stage('Deploy to Test Cluster') {
      steps {
        withCredentials([file(credentialsId: 'k8s-kubeconfig', variable: 'KUBECONFIG')]) {
          sh "kubectl -n idea-validator set image deploy/gateway-ui gateway-ui=${REGISTRY}/idea-validator-gateway:${TAG}"
          sh "kubectl -n idea-validator set image deploy/orchestrator orchestrator=${REGISTRY}/idea-validator-orchestrator:${TAG}"
          sh "kubectl -n idea-validator set image deploy/tool-layer-m5 tool-layer=${REGISTRY}/idea-validator-m5:${TAG}"
          sh "kubectl -n idea-validator set image deploy/kb-rag-m6 kb-rag=${REGISTRY}/idea-validator-kb:${TAG}"
          sh "kubectl -n idea-validator set image deploy/verdict-m11 verdict-m11=${REGISTRY}/idea-validator-verdict:${TAG}"
          sh "kubectl -n idea-validator set image deploy/scorer-m10 scorer-m10=${REGISTRY}/idea-validator-scorer:${TAG}"
          sh 'kubectl -n idea-validator rollout status deploy/gateway-ui --timeout=120s'
        }
      }
    }
    stage('Smoke Test') {
      steps {
        sh 'curl -fsS http://gateway-ui.idea-validator.svc.cluster.local/api/ready'
      }
    }
    stage('Nightly Full Evaluation') {
      when { triggeredBy 'TimerTrigger' }
      steps {
        withCredentials([file(credentialsId: 'k8s-kubeconfig', variable: 'KUBECONFIG')]) {
          sh 'kubectl -n idea-validator delete job eval-harness --ignore-not-found'
          sh 'kubectl apply -f k8s/manifests.yaml'
        }
        sh 'npm test'
      }
    }
  }
  post {
    failure {
      echo 'Pipeline failed — stopping delivery. Rollback with: kubectl -n idea-validator rollout undo deploy/gateway-ui'
    }
  }
}
